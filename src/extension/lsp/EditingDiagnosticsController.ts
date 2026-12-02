import * as vscode from "vscode";
import type { LanguageClient, Middleware } from "vscode-languageclient/node";

const METHOD = "hledger/didChangeEditingLine";
const SETTING = "diagnostics.deferWhileEditing";

interface ActiveEdit {
  document: vscode.TextDocument;
  version: number;
  line: number;
}

interface EditingLineParams {
  textDocument: {
    uri: string;
    version: number;
  };
  line: number | null;
}

function supportsEditingLine(client: LanguageClient): boolean {
  const experimental: unknown = client.initializeResult?.capabilities.experimental;
  if (typeof experimental !== "object" || experimental === null) {
    return false;
  }
  const diagnostics: unknown = (experimental as Record<string, unknown>)["hledgerDiagnostics"];
  return typeof diagnostics === "object" && diagnostics !== null &&
    (diagnostics as Record<string, unknown>)["editingLine"] === true;
}

function isSingleLineEdit(event: vscode.TextDocumentChangeEvent, line: number): boolean {
  return event.contentChanges.length > 0 && event.contentChanges.every(change =>
    change.range.start.line === line &&
    change.range.end.line === line &&
    !/[\r\n]/.test(change.text)
  );
}

/**
 * Opts in to hledger-lsp's edited-line diagnostics. The server hides errors on
 * the line under the cursor and related transaction balance errors until the
 * edit ends. Every notification is tied to a document version, so a delayed
 * change cannot hide diagnostics after a newer edit.
 */
export class EditingDiagnosticsController implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly activeEdits = new Map<string, ActiveEdit>();
  private disposed = false;

  constructor(private readonly getClient: () => LanguageClient | null) {
    this.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration(`hledger.${SETTING}`) && !this.enabled()) {
          void this.endAll();
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(() => {
        void this.endAll();
      }),
      vscode.window.onDidChangeTextEditorSelection(event => this.onSelectionChange(event)),
      vscode.window.onDidChangeWindowState(state => {
        if (!state.focused) {
          void this.endAll();
        }
      }),
      vscode.workspace.onDidCloseTextDocument(document => {
        this.activeEdits.delete(document.uri.toString());
      }),
    );
  }

  readonly middleware: Middleware = {
    didChange: async (event, next) => {
      const version = event.document.version;
      const line = vscode.window.activeTextEditor?.selection.active.line;
      const eligible = this.isEligible(event, line);

      await next(event);
      if (this.disposed) {
        return;
      }
      if (!eligible) {
        await this.clearForVersion(event.document, version);
        return;
      }
      await this.recordEdit(event.document, version, line);
    },

    didSave: async (document, next) => {
      await next(document);
      if (!this.disposed) {
        await this.end(document.uri.toString());
      }
    },
  };

  private enabled(): boolean {
    return vscode.workspace.getConfiguration("hledger").get<boolean>(SETTING, false);
  }

  private isEligible(event: vscode.TextDocumentChangeEvent, line: number | undefined): line is number {
    const editor = vscode.window.activeTextEditor;
    return this.enabled() &&
      event.document.languageId === "hledger" &&
      editor?.document === event.document &&
      editor.selections.length === 1 &&
      line !== undefined &&
      isSingleLineEdit(event, line);
  }

  private async recordEdit(document: vscode.TextDocument, version: number, line: number): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!this.enabled() || document.version !== version ||
      editor?.document !== document || editor.selections.length !== 1 ||
      editor.selection.active.line !== line) {
      // The cursor moved while didChange was in flight; no edit was announced.
      await this.clearForVersion(document, version);
      return;
    }

    const client = this.getClient();
    if (client === null || !supportsEditingLine(client)) {
      await this.clearForVersion(document, version);
      return;
    }

    const previous = this.activeEdits.get(document.uri.toString());
    if (previous !== undefined && previous.version > version) {
      return;
    }

    const params: EditingLineParams = {
      textDocument: { uri: document.uri.toString(), version },
      line,
    };
    try {
      await client.sendNotification(METHOD, params);
      if (this.disposed) {
        return;
      }
      const current = this.activeEdits.get(document.uri.toString());
      if (current === undefined || current.version <= version) {
        this.activeEdits.set(document.uri.toString(), { document, version, line });
      }
    } catch (error) {
      console.warn("HLedger editing-line diagnostics notification failed:", error);
      const current = this.activeEdits.get(document.uri.toString());
      if (current?.version === version) {
        this.activeEdits.delete(document.uri.toString());
      }
    }
  }

  private onSelectionChange(event: vscode.TextEditorSelectionChangeEvent): void {
    const edit = this.activeEdits.get(event.textEditor.document.uri.toString());
    if (edit?.document !== event.textEditor.document) {
      return;
    }
    if (event.selections.length !== 1 || event.selections[0]?.active.line !== edit.line) {
      void this.end(edit.document.uri.toString());
    }
  }

  private async clearForVersion(document: vscode.TextDocument, version: number): Promise<void> {
    const edit = this.activeEdits.get(document.uri.toString());
    if (edit !== undefined && edit.version <= version) {
      await this.end(document.uri.toString());
    }
  }

  private async end(uri: string): Promise<void> {
    const edit = this.activeEdits.get(uri);
    if (edit === undefined) {
      return;
    }
    this.activeEdits.delete(uri);
    if (this.disposed) {
      return;
    }

    const client = this.getClient();
    if (client === null) {
      return;
    }
    const params: EditingLineParams = {
      textDocument: { uri, version: edit.document.version },
      line: null,
    };
    try {
      await client.sendNotification(METHOD, params);
    } catch (error) {
      console.warn("HLedger editing-line diagnostics reset failed:", error);
    }
  }

  private async endAll(): Promise<void> {
    const edits = [...this.activeEdits.entries()];
    await Promise.all(edits.map(([uri]) => this.end(uri)));
  }

  dispose(): void {
    this.disposed = true;
    this.activeEdits.clear();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }
}

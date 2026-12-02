import * as vscode from "vscode";
import type { LanguageClient } from "vscode-languageclient/node";
import { EditingDiagnosticsController } from "../EditingDiagnosticsController";

const METHOD = "hledger/didChangeEditingLine";
const SETTING = "diagnostics.deferWhileEditing";

describe("EditingDiagnosticsController", () => {
  let controller: EditingDiagnosticsController;
  let document: vscode.TextDocument;
  let editor: vscode.TextEditor;
  let version: number;
  let client: LanguageClient;
  let sendNotification: ReturnType<typeof vi.fn>;
  let changeConfiguration: (event: vscode.ConfigurationChangeEvent) => void;
  let changeSelection: (event: vscode.TextEditorSelectionChangeEvent) => void;
  let changeActiveEditor: (editor: vscode.TextEditor | undefined) => void;
  let changeWindowState: (state: vscode.WindowState) => void;
  let closeDocument: (document: vscode.TextDocument) => void;

  function setSetting(enabled: boolean): void {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) =>
        key === SETTING ? enabled : defaultValue
      ),
      update: vi.fn(),
      has: vi.fn(() => false),
      inspect: vi.fn(),
    } as unknown as vscode.WorkspaceConfiguration);
  }

  function createClient(supportsEditingLine = true): LanguageClient {
    sendNotification = vi.fn().mockResolvedValue(undefined);
    return {
      initializeResult: {
        capabilities: {
          experimental: supportsEditingLine
            ? { hledgerDiagnostics: { editingLine: true } }
            : {},
        },
      },
      sendNotification,
    } as unknown as LanguageClient;
  }

  function setCursor(line: number): void {
    const selection = new vscode.Selection(line, 0, line, 0);
    editor.selection = selection;
    editor.selections = [selection];
  }

  function editEvent(
    line: number,
    changes: Array<{ startLine: number; endLine: number; text: string }> = [
      { startLine: line, endLine: line, text: "x" },
    ],
  ): vscode.TextDocumentChangeEvent {
    version++;
    return {
      document,
      reason: undefined,
      contentChanges: changes.map((change, index) => ({
        range: new vscode.Range(
          change.startLine,
          index,
          change.endLine,
          index + 1,
        ),
        rangeOffset: index,
        rangeLength: 1,
        text: change.text,
      })),
    } as vscode.TextDocumentChangeEvent;
  }

  function run(
    event: vscode.TextDocumentChangeEvent,
    next = vi.fn().mockResolvedValue(undefined),
  ): Promise<void> {
    return controller.middleware.didChange!(event, next);
  }

  function lastNotification(): unknown {
    return sendNotification.mock.calls[sendNotification.mock.calls.length - 1];
  }

  beforeEach(() => {
    version = 1;
    setSetting(true);
    document = {
      languageId: "hledger",
      uri: vscode.Uri.file("/test.journal"),
      get version() {
        return version;
      },
    } as vscode.TextDocument;
    editor = { document } as vscode.TextEditor;
    setCursor(1);
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      writable: true,
      configurable: true,
    });

    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockImplementation(
      listener => {
        changeConfiguration = listener;
        return { dispose: vi.fn() };
      },
    );
    vi.mocked(vscode.window.onDidChangeTextEditorSelection).mockImplementation(
      listener => {
        changeSelection = listener;
        return { dispose: vi.fn() };
      },
    );
    vi.mocked(vscode.window.onDidChangeActiveTextEditor).mockImplementation(
      listener => {
        changeActiveEditor = listener;
        return { dispose: vi.fn() };
      },
    );
    vi.mocked(vscode.window.onDidChangeWindowState).mockImplementation(
      listener => {
        changeWindowState = listener;
        return { dispose: vi.fn() };
      },
    );
    vi.mocked(vscode.workspace.onDidCloseTextDocument).mockImplementation(
      listener => {
        closeDocument = listener;
        return { dispose: vi.fn() };
      },
    );

    client = createClient();
    controller = new EditingDiagnosticsController(() => client);
  });

  afterEach(() => {
    controller.dispose();
  });

  it("sends the edited line only after the document change", async () => {
    const order: string[] = [];
    const next = vi.fn().mockImplementation(async () => {
      order.push("didChange");
    });
    sendNotification.mockImplementation(async () => {
      order.push("editingLine");
    });

    await run(editEvent(1), next);

    expect(order).toEqual(["didChange", "editingLine"]);
    expect(sendNotification).toHaveBeenCalledWith(METHOD, {
      textDocument: {
        uri: "file:///test.journal",
        version: 2,
      },
      line: 1,
    });
  });

  it("does nothing when the setting is disabled", async () => {
    setSetting(false);
    const next = vi.fn().mockResolvedValue(undefined);

    await run(editEvent(1), next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("does nothing when the server lacks the editing-line capability", async () => {
    client = createClient(false);
    controller.dispose();
    controller = new EditingDiagnosticsController(() => client);

    await run(editEvent(1));

    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("does not hide diagnostics for a multi-line change", async () => {
    await run(editEvent(1, [
      { startLine: 1, endLine: 2, text: "replacement\n" },
    ]));

    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("clears an active edit after a multi-line change", async () => {
    await run(editEvent(1));

    await run(editEvent(1, [
      { startLine: 1, endLine: 2, text: "replacement\n" },
    ]));

    expect(lastNotification()).toEqual([
      METHOD,
      {
        textDocument: {
          uri: "file:///test.journal",
          version: 3,
        },
        line: null,
      },
    ]);
  });

  it("ignores changes in a background document", async () => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      writable: true,
      configurable: true,
    });

    await run(editEvent(1));

    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("keeps the edit active while the cursor stays on the same line", async () => {
    await run(editEvent(1));
    setCursor(1);

    changeSelection({
      textEditor: editor,
      selections: editor.selections,
      kind: undefined,
    });

    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("ends the edit when the cursor leaves the line", async () => {
    await run(editEvent(1));
    setCursor(2);

    changeSelection({
      textEditor: editor,
      selections: editor.selections,
      kind: undefined,
    });

    await vi.waitFor(() => {
      expect(lastNotification()).toEqual([
        METHOD,
        {
          textDocument: {
            uri: "file:///test.journal",
            version: 2,
          },
          line: null,
        },
      ]);
    });
  });

  it("ends the edit after saving", async () => {
    await run(editEvent(1));
    const next = vi.fn().mockResolvedValue(undefined);

    await controller.middleware.didSave!(document, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(lastNotification()).toEqual([
      METHOD,
      {
        textDocument: {
          uri: "file:///test.journal",
          version: 2,
        },
        line: null,
      },
    ]);
  });

  it("ends the edit when another editor becomes active", async () => {
    await run(editEvent(1));

    changeActiveEditor({ document: { uri: vscode.Uri.file("/other.journal") } } as vscode.TextEditor);

    await vi.waitFor(() => {
      expect(lastNotification()).toEqual([
        METHOD,
        {
          textDocument: {
            uri: "file:///test.journal",
            version: 2,
          },
          line: null,
        },
      ]);
    });
  });

  it("ends the edit when the window loses focus", async () => {
    await run(editEvent(1));

    changeWindowState({ focused: false } as vscode.WindowState);

    await vi.waitFor(() => {
      expect(lastNotification()).toEqual([
        METHOD,
        {
          textDocument: {
            uri: "file:///test.journal",
            version: 2,
          },
          line: null,
        },
      ]);
    });
  });

  it("forgets the edit when its document closes", async () => {
    await run(editEvent(1));

    closeDocument(document);
    changeWindowState({ focused: false } as vscode.WindowState);

    await Promise.resolve();
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("ends the edit when the setting is turned off", async () => {
    await run(editEvent(1));
    setSetting(false);

    changeConfiguration({
      affectsConfiguration: () => true,
    } as vscode.ConfigurationChangeEvent);

    await vi.waitFor(() => {
      expect(lastNotification()).toEqual([
        METHOD,
        {
          textDocument: {
            uri: "file:///test.journal",
            version: 2,
          },
          line: null,
        },
      ]);
    });
  });

  it("does not let an older change hide diagnostics after a newer edit", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const slowNext = vi.fn().mockImplementation(async () => {
      await gate;
    });

    const older = run(editEvent(1), slowNext);
    await run(editEvent(1));

    release();
    await older;

    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(METHOD, {
      textDocument: {
        uri: "file:///test.journal",
        version: 3,
      },
      line: 1,
    });
  });

  it("does not hide diagnostics after the cursor moved during the document change", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const slowNext = vi.fn().mockImplementation(async () => {
      await gate;
    });

    const pending = run(editEvent(1), slowNext);
    setCursor(2);
    changeSelection({
      textEditor: editor,
      selections: editor.selections,
      kind: undefined,
    });
    release();
    await pending;

    expect(sendNotification).not.toHaveBeenCalled();
  });
});

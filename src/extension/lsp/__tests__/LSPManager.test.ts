import type { Mock } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { BinaryManager } from "../BinaryManager";
import { LSPManager, LSPStatus } from "../LSPManager";
import { LanguageClient } from "vscode-languageclient/node";
import * as vscode from "vscode";

vi.mock("undici", () => ({
  fetch: vi.fn(),
  EnvHttpProxyAgent: vi.fn(),
}));

interface UndiciMock {
  fetch: Mock;
  EnvHttpProxyAgent: Mock;
}

const { fetch: mockUndiciFetch, EnvHttpProxyAgent: mockEnvHttpProxyAgent } =
  (await vi.importMock<UndiciMock>("undici")) as UndiciMock;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("LSPManager", () => {
  let tempDir: string;
  let mockContext: any;
  let originalGetConfiguration: any;
  // Outside globalStorage, so a custom binary is never mistaken for the
  // managed download.
  let customDir: string;

  function writeCustomBinary(): string {
    const binaryPath = path.join(customDir, "hledger-lsp-custom");
    fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
    fs.chmodSync(binaryPath, 0o755);
    return binaryPath;
  }

  function useCustomPath(customPath: string): void {
    vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
      get: (key: string) => (key === "path" ? customPath : undefined),
    });
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hledger-lsp-test-"));
    customDir = fs.mkdtempSync(path.join(os.tmpdir(), "hledger-lsp-custom-"));

    mockContext = {
      globalStorageUri: { fsPath: tempDir },
      subscriptions: [],
    };

    originalGetConfiguration = vscode.workspace.getConfiguration;
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(customDir, { recursive: true, force: true });
    vscode.workspace.getConfiguration = originalGetConfiguration;
  });

  describe("initial state", () => {
    it("starts with not_installed status when no binary", () => {
      const manager = new LSPManager(mockContext);

      expect(manager.getStatus()).toBe(LSPStatus.NotInstalled);
    });

    it("reports stopped, not not-installed, for an executable custom path", async () => {
      useCustomPath(writeCustomBinary());
      const listener = vi.fn();

      const manager = new LSPManager(mockContext);
      manager.onStatusChange(listener);

      await vi.waitFor(() => {
        expect(manager.getStatus()).toBe(LSPStatus.Stopped);
      });
      expect(listener).toHaveBeenCalledWith(LSPStatus.Stopped);
    });

    it("does not read proxy configuration while activating", () => {
      vscode.workspace.getConfiguration = vi.fn();

      new LSPManager(mockContext);

      expect(vscode.workspace.getConfiguration).not.toHaveBeenCalledWith("http");
      expect(mockEnvHttpProxyAgent).not.toHaveBeenCalled();
    });
  });

  describe("getStoragePath", () => {
    it("returns path based on context storage", () => {
      const manager = new LSPManager(mockContext);

      expect(manager.getStoragePath()).toBe(tempDir);
    });
  });

  describe("isServerAvailable", () => {
    it("returns false when server not installed", async () => {
      const manager = new LSPManager(mockContext);

      const available = await manager.isServerAvailable();

      expect(available).toBe(false);
    });

    it("returns true when server is installed", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);

      const available = await manager.isServerAvailable();

      expect(available).toBe(true);
    });

    // Issue #347: a server set in hledger.lsp.path was not started on
    // activation because only the managed download was looked for.
    it("returns true for an executable custom path without a managed binary", async () => {
      const customPath = writeCustomBinary();
      useCustomPath(customPath);

      const manager = new LSPManager(mockContext);

      expect(await manager.isServerAvailable()).toBe(true);
    });

    it("returns false for a missing custom path even with a managed binary", async () => {
      const managedPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(managedPath, "#!/bin/bash\necho test");
      fs.chmodSync(managedPath, 0o755);
      useCustomPath(path.join(customDir, "missing-hledger-lsp"));

      const manager = new LSPManager(mockContext);

      expect(await manager.isServerAvailable()).toBe(false);
    });
  });

  describe("getVersion", () => {
    it("returns null when not installed", async () => {
      const manager = new LSPManager(mockContext);

      const version = await manager.getVersion();

      expect(version).toBeNull();
    });

    it("returns null when only version metadata remains", async () => {
      fs.writeFileSync(path.join(tempDir, "version.txt"), "v0.1.0");

      const manager = new LSPManager(mockContext);

      const version = await manager.getVersion();

      expect(version).toBeNull();
    });
  });

  describe("checkForUpdates", () => {
    it("offers an update when the installed binary has no readable version", async () => {
      vi.spyOn(BinaryManager.prototype, "getInstalledVersion").mockResolvedValue(null);
      vi.spyOn(BinaryManager.prototype, "getLatestRelease").mockResolvedValue({
        version: "v0.3.5",
        assets: [],
      });
      const manager = new LSPManager(mockContext);

      expect(await manager.checkForUpdates()).toEqual({
        hasUpdate: true,
        currentVersion: null,
        latestVersion: "v0.3.5",
      });
    });

    it("does not offer an update for an unreadable custom binary", async () => {
      useCustomPath(path.join(customDir, "unreadable-hledger-lsp"));
      vi.spyOn(BinaryManager.prototype, "getVersionOfBinary").mockResolvedValue(null);
      vi.spyOn(BinaryManager.prototype, "getLatestRelease").mockResolvedValue({
        version: "v0.3.5",
        assets: [],
      });
      const manager = new LSPManager(mockContext);

      expect(await manager.checkForUpdates()).toEqual({
        hasUpdate: false,
        currentVersion: null,
        latestVersion: "v0.3.5",
      });
    });

    it("offers an update when the binary is older than its recorded version", async () => {
      fs.writeFileSync(path.join(tempDir, "version.txt"), "v0.2.56");
      vi.spyOn(BinaryManager.prototype, "getInstalledVersion").mockResolvedValue("v0.2.49");
      vi.spyOn(BinaryManager.prototype, "getLatestRelease").mockResolvedValue({ version: "v0.2.56", assets: [] });
      const manager = new LSPManager(mockContext);

      expect(await manager.getVersion()).toBe("v0.2.49");
      expect(await manager.checkForUpdates()).toEqual({
        hasUpdate: true,
        currentVersion: "v0.2.49",
        latestVersion: "v0.2.56",
      });
    });
  });

  describe("dispose", () => {
    it("can be disposed safely", () => {
      const manager = new LSPManager(mockContext);

      expect(() => manager.dispose()).not.toThrow();
    });

    it("always disposes the binary manager", () => {
      const dispose = vi.spyOn(BinaryManager.prototype, "dispose");
      const manager = new LSPManager(mockContext);

      manager.dispose();

      expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("rejects a deferred update check after deactivate without proxy resurrection", async () => {
      const version = createDeferred<string | null>();
      const getInstalledVersion = vi
        .spyOn(BinaryManager.prototype, "getInstalledVersion")
        .mockReturnValue(version.promise);

      // getVersion() consults the custom-path setting before the managed
      // binary, so the mock needs a shape the settings reader accepts; the
      // network settings must still not be read after dispose.
      vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
        get: () => undefined,
      });
      const manager = new LSPManager(mockContext);
      const updateCheck = manager.checkForUpdates();

      manager.dispose();
      version.resolve(null);

      await expect(updateCheck).rejects.toThrow("disposed");
      expect(vscode.workspace.getConfiguration).not.toHaveBeenCalledWith("http");
      expect(mockEnvHttpProxyAgent).not.toHaveBeenCalled();
      expect(mockUndiciFetch).not.toHaveBeenCalled();

      getInstalledVersion.mockRestore();
    });
  });

  describe("getBinaryPath", () => {
    it("returns auto-downloaded path when no custom path set", () => {
      const manager = new LSPManager(mockContext);

      const binaryPath = manager.getBinaryPath();

      expect(binaryPath).toContain(tempDir);
      expect(binaryPath).toMatch(/hledger-lsp(\.exe)?$/);
    });

    it("accepts Windows-style path with backslashes", () => {
      vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
        get: (key: string) => {
          if (key === "path") return "C:\\tools\\hledger-lsp.exe";
          return undefined;
        },
      });

      const manager = new LSPManager(mockContext);

      expect(manager.getBinaryPath()).toBe("C:\\tools\\hledger-lsp.exe");
    });

    it("accepts path with shell metacharacters (no shell is spawned)", () => {
      vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
        get: (key: string) => {
          if (key === "path") return "/path/to/lsp; rm -rf /";
          return undefined;
        },
      });

      const manager = new LSPManager(mockContext);

      expect(manager.getBinaryPath()).toBe("/path/to/lsp; rm -rf /");
    });

    it("returns custom path when valid and set", () => {
      const customPath = "/valid/path/to/hledger-lsp";
      vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
        get: (key: string) => {
          if (key === "path") return customPath;
          return undefined;
        },
      });

      const manager = new LSPManager(mockContext);

      expect(manager.getBinaryPath()).toBe(customPath);
    });
  });

  describe("start", () => {
    it("throws when server not installed and no custom path", async () => {
      const manager = new LSPManager(mockContext);

      await expect(manager.start()).rejects.toThrow(/not installed/);
    });

    it("throws when custom binary not found", async () => {
      vscode.workspace.getConfiguration = vi.fn().mockReturnValue({
        get: (key: string) => {
          if (key === "path") return "/nonexistent/hledger-lsp";
          if (key === "debug") return false;
          return undefined;
        },
      });

      const manager = new LSPManager(mockContext);

      await expect(manager.start()).rejects.toThrow(/not found at/);
    });

    it("starts successfully when binary exists", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);

      await manager.start();

      expect(manager.getStatus()).toBe(LSPStatus.Running);
      expect(manager.getClient()).not.toBeNull();

      manager.dispose();
    });
  });

  describe("lifecycle serialization", () => {
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((res) => { resolve = res; });
      return { promise, resolve };
    };

    it("reuses one client when start is requested twice", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const gate = deferred();
      const startSpy = vi
        .spyOn(LanguageClient.prototype, "start")
        .mockImplementation(async () => { await gate.promise; });

      const manager = new LSPManager(mockContext);
      const first = manager.start();
      const second = manager.start();

      gate.resolve();
      await Promise.all([first, second]);

      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(manager.getStatus()).toBe(LSPStatus.Running);

      startSpy.mockRestore();
      manager.dispose();
    });

    it("stops and restarts without leaving a client behind", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const startSpy = vi
        .spyOn(LanguageClient.prototype, "start")
        .mockResolvedValue(undefined);
      const stopSpy = vi
        .spyOn(LanguageClient.prototype, "stop")
        .mockResolvedValue(undefined);

      const manager = new LSPManager(mockContext);
      await manager.start();
      await manager.restart();

      expect(manager.getStatus()).toBe(LSPStatus.Running);
      expect(manager.getClient()).not.toBeNull();

      startSpy.mockRestore();
      stopSpy.mockRestore();
      manager.dispose();
    });
  });

  describe("stop", () => {
    it("is no-op when not started", async () => {
      const manager = new LSPManager(mockContext);

      await manager.stop();

      expect(manager.getStatus()).toBe(LSPStatus.NotInstalled);
    });

    it("stops running client", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);
      await manager.start();

      await manager.stop();

      expect(manager.getStatus()).toBe(LSPStatus.Stopped);
      expect(manager.getClient()).toBeNull();
    });
  });

  describe("restart", () => {
    it("stops and starts the server", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);
      await manager.start();

      await manager.restart();

      expect(manager.getStatus()).toBe(LSPStatus.Running);

      manager.dispose();
    });
  });

  describe("update", () => {
    it("keeps the running server when verification fails before installation", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const download = vi
        .spyOn(BinaryManager.prototype, "download")
        .mockRejectedValue(new Error("Signature verification failed"));
      const manager = new LSPManager(mockContext);
      await manager.start();
      const runningClient = manager.getClient();

      await expect(manager.update()).rejects.toThrow(
        "Signature verification failed"
      );

      expect(manager.getClient()).toBe(runningClient);
      expect(manager.getStatus()).toBe(LSPStatus.Running);

      download.mockRestore();
      manager.dispose();
    });

    it("stops the running server only after the binary is verified", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);
      await manager.start();
      const runningClient = manager.getClient();
      const download = vi
        .spyOn(BinaryManager.prototype, "download")
        .mockImplementation(async (_onProgress, beforeInstall) => {
          expect(manager.getClient()).toBe(runningClient);
          await beforeInstall?.();
          expect(manager.getClient()).toBeNull();
        });

      await manager.update();

      expect(manager.getStatus()).toBe(LSPStatus.Running);
      expect(manager.getClient()).not.toBe(runningClient);

      download.mockRestore();
      manager.dispose();
    });

    it("restarts the old server when installation fails after it was stopped", async () => {
      const binaryPath = path.join(tempDir, "hledger-lsp");
      fs.writeFileSync(binaryPath, "#!/bin/bash\necho test");
      fs.chmodSync(binaryPath, 0o755);

      const manager = new LSPManager(mockContext);
      await manager.start();
      const download = vi
        .spyOn(BinaryManager.prototype, "download")
        .mockImplementation(async (_onProgress, beforeInstall) => {
          await beforeInstall?.();
          throw new Error("Atomic install failed");
        });

      await expect(manager.update()).rejects.toThrow("Atomic install failed");

      expect(manager.getStatus()).toBe(LSPStatus.Running);
      expect(manager.getClient()).not.toBeNull();

      download.mockRestore();
      manager.dispose();
    });
  });
});

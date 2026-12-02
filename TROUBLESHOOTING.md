# Troubleshooting Guide

Quick Navigation:

- [Installation Issues](#installation-issues)
- [Completion Problems](#completion-problems)
- [Inline Completions](#inline-completions-not-showing)
- [Performance Issues](#performance-issues)
- [CLI Integration](#cli-integration)
- [Syntax Highlighting](#syntax-highlighting)
- [Language Server Issues](#language-server-issues)
- [Known Issues](#known-issues)
- [Getting Help](#getting-help)

---

## Installation Issues

### Extension Not Activating

**Symptoms:** Extension doesn't load, no hledger features available

**Solutions:**

1. Check file extension is `.journal`, `.hledger`, or `.ledger`
2. Verify language mode: Click language indicator (bottom-right) → Select "hledger"
3. Reload window: `Ctrl+Shift+P` → "Developer: Reload Window"

### File Association Problems

**Symptoms:** Files open as plain text

**Solutions:**

1. Right-click file → "Open With..." → "hledger"
2. Add to settings.json:

   ```json
   "files.associations": {
       "*.journal": "hledger",
       "*.hledger": "hledger",
       "*.ledger": "hledger"
   }
   ```

---

## Completion Problems

### Completions Not Appearing

**Symptoms:** No suggestions when typing

**Solutions:**

1. Manual trigger: Press `Ctrl+Space`
2. Check setting: `hledger.autoCompletion.enabled` should be `true`
3. Verify trigger characters work:
   - Type digit (0-9) for dates
   - Type `:` for account hierarchy
   - Type `@` for commodities
4. Check workspace: Completions need at least one transaction

### Wrong Suggestions

**Symptoms:** Irrelevant completions, wrong context

**Solutions:**

1. Completions are context-aware based on cursor position
2. Verify cursor is in correct position:
   - Line start (after date) → Payees
   - After account name → Sub-accounts
   - After amount → Commodities
3. Force refresh: Save file or reload window

### Slow Completions

**Symptoms:** Delay before suggestions appear

**Solutions:**

1. Large file? Consider splitting journals with `include`
2. Check CPU usage during completion
3. Try disabling semantic tokens: `"editor.semanticHighlighting.enabled": false`

### Inline Completions Not Showing

**Symptoms:** No posting template appears as ghost text after pressing Enter on a transaction header

**Solutions:**

1. Check setting: `hledger.features.inlineCompletion` should be `true`
2. Ensure payee exists in journal history (inline completions learn from existing transactions)
3. Check cursor position: it must be on the new indented line after a transaction header
4. Ensure not in snippet mode: ghost text is disabled during snippet editing (Tab navigation)
5. **Ensure Language Server is running:** Inline completions require hledger-lsp. Check with `Ctrl+Shift+P` → "HLedger: Show Language Server Version"

### Cursor Jumps After Pressing Tab

**Symptoms:** Tab moves the cursor to the amount column, then a greyed-out amount such as `= 20.50 USD` appears and the cursor no longer lines up with the amounts above.

**Cause:** That text is an inlay hint showing the amount hledger infers for the posting. Inlay hints are drawn inside the line, so they push everything to their right — including the alignment padding and the cursor. `hledger.features.inlineCompletion` does not control them; it governs ghost text completions, which are a different feature.

**Solutions:**

1. Turn the hints off: `"hledger.inlayHints.inferredAmounts": false` (this is the default)
2. To write the amount into the file instead, press `Cmd+K =` / `Ctrl+K =` (**HLedger: Insert Inferred Amount**). It aligns the amount to the amount column and works whether or not the hints are shown.
3. Update the Language Server: `Ctrl+Shift+P` → "HLedger: Install/Update Language Server". Older servers anchor the hint next to the account name, which shifts the cursor the moment the hint appears.

### Feature Settings Have No Effect

**Symptoms:** Toggling a `hledger.features.*` setting changes nothing.

**Cause:** The Language Server registers its capabilities once, during startup.

**Solution:** Accept the "Restart Server" prompt shown after the change, or run `Ctrl+Shift+P` → "HLedger: Restart Language Server". Settings outside `hledger.features.*` — including `hledger.inlayHints.*` — apply immediately.

---

## Performance Issues

### Slow Performance with Large Files

**Symptoms:** Lag when editing, slow completions

**Solutions:**

1. Split large journal into monthly/yearly files:

   ```hledger
   include 2024-01.journal
   include 2024-02.journal
   ```

2. Increase cache: Extension caches parsed data automatically
3. Disable semantic highlighting for large files:

   ```json
   "hledger.features.semanticTokens": false
   ```

### High Memory Usage

**Symptoms:** VS Code uses excessive memory

**Solutions:**

1. Reload window: `Ctrl+Shift+P` → "Developer: Reload Window"
2. Check workspace size: Reduce number of included files
3. Restart VS Code completely

### Extension Activation Slow

**Symptoms:** Delay when opening hledger files

**Solutions:**

1. Check hledger PATH resolution (may scan slow file systems)
2. Set explicit path: `hledger.cli.path` in settings
3. Disable CLI integration if not needed
4. Note: Extension now has 5-second timeout protection to prevent hanging on slow file systems

---

## CLI Integration

### Commands Timing Out

**Symptoms:** "Failed to run hledger" errors

**Solutions:**

1. Verify hledger installed: `hledger --version` in terminal
2. Configure path explicitly:

   ```json
   "hledger.cli.path": "/usr/local/bin/hledger"
   ```

3. Check journal file size - large files take longer
4. Extension has 5-second timeout for PATH resolution - if timeout occurs frequently, set explicit path

### CLI Not Found

**Symptoms:** "hledger executable not found"

**Solutions:**

1. Install hledger: [Installation Guide](https://hledger.org/install.html)
2. Verify in PATH: Run `which hledger` (Unix) or `where hledger` (Windows)
3. Set custom path in settings: `hledger.cli.path`

### Wrong Journal File Used

**Symptoms:** Commands show data from wrong file

**Solutions:**
Resolution priority:

1. `LEDGER_FILE` environment variable (validated for security)
2. `hledger.cli.journalFile` setting (validated for security)
3. Current open file

Set explicitly in settings:

```json
"hledger.cli.journalFile": "/path/to/main.journal"
```

**Security Note:** hledger is invoked with an argument list, never through a shell, so shell metacharacters in a path are ordinary characters. A path is rejected only when it cannot be used at all: it contains a NUL byte or a line break, or the file is missing or unreadable. If a CLI command reports "Path does not exist or is not accessible", check the value of `LEDGER_FILE`, `hledger.cli.journalFile`, and whether the file is readable by your user.

### Progress Indicators

**Feature:** CLI commands now show progress notifications

When you run CLI commands (balance, stats, incomestatement), you'll see:

- "Running hledger balance..." notification appears
- Notification disappears when command completes
- Better visual feedback for potentially slow operations

---

## Syntax Highlighting

### No Colors / Plain Text

**Symptoms:** File appears black and white

**Solutions:**

1. **Verify language mode:** Click bottom-right → Select "hledger"
   - Basic TextMate syntax highlighting works WITHOUT the Language Server
   - If you see no colors at all, this is likely a language mode issue

2. **For rich semantic highlighting (optional):**
   - Verify Language Server is running: View → Output → "HLedger Language Server"
   - Enable semantic tokens:
     ```json
     "editor.semanticHighlighting.enabled": true,
     "hledger.features.semanticTokens": true
     ```

3. Check theme compatibility: Try different color theme

### Wrong Colors

**Symptoms:** Colors don't match expectation

**Solutions:**

1. **Two highlighting modes:**
   - **TextMate grammar** (basic, always available): Uses standard scopes styled by your theme
   - **Semantic tokens** (rich, requires LSP): Context-aware highlighting from Language Server

2. **Colors adapt to your VS Code theme:** The extension uses standard TextMate scopes (e.g., `entity.name.function`, `constant.numeric`) that are styled differently by each theme.

3. **Customize colors per token type (recommended):**

   ```json
   "editor.semanticTokenColorCustomizations": {
       "rules": {
           "account:hledger": "#0EA5E9",
           "payee:hledger": "#EF4444",
           "date:hledger": "#22C55E",
           "amount:hledger": "#F59E0B",
           "commodity:hledger": "#A855F7",
           "tag:hledger": "#EC4899"
       }
   }
   ```

4. **Alternative: Customize TextMate scopes globally:**

   ```json
   "editor.tokenColorCustomizations": {
       "textMateRules": [
           { "scope": "entity.name.function", "settings": { "foreground": "#DCDCAA" } },
           { "scope": "constant.numeric", "settings": { "foreground": "#B5CEA8" } }
       ]
   }
   ```

   ⚠️ This affects ALL languages, not just hledger.

### Highlighting Breaks

**Symptoms:** Colors incorrect after certain point

**Solutions:**

1. Syntax error in journal file
2. Reload window: `Ctrl+Shift+P` → "Reload Window"
3. Check for unclosed strings or directives

---

## Language Server Issues

### LSP Not Starting

**Symptoms:** No completions, no diagnostics, no semantic highlighting (basic TextMate highlighting still works)

The Language Server is auto-installed on first activation. If it is not installed, the auto-install prompt was likely declined or the download failed.

**Solutions:**

1. **Check Language Server status:**
   - Run: `Ctrl+Shift+P` → "HLedger: Show Language Server Version"
   - If "not installed", run: `Ctrl+Shift+P` → "HLedger: Install/Update Language Server"

2. **Check Output panel for errors:**
   - View → Output → "HLedger Language Server"
   - Successful start shows: `HLedger LSP server started successfully`
   - Errors show specific failure reason

3. **Manual installation (fallback if auto-install fails):**
   - Download binary from: https://github.com/juev/hledger-lsp/releases
   - Extract to a permanent location
   - Set in settings: `"hledger.lsp.path": "/path/to/hledger-lsp"`

4. **Corporate proxy:** Set VS Code's `http.proxy` to use that proxy for both HTTP and HTTPS Language Server downloads. If `http.proxy` is empty, downloads use `HTTP_PROXY` and `HTTPS_PROXY`; `NO_PROXY` still bypasses the proxy for matching hosts. Reload VS Code after changing proxy settings. Manual installation remains available if the network policy requires a proxy method the extension does not support.

### Custom Server Starts Only After a Restart

Earlier versions did not start a server set in `hledger.lsp.path` when VS Code opened a journal. The status bar showed the server as not installed until **HLedger: Restart Language Server** was run or the status bar item was clicked.

Update the extension. It now starts the configured executable on activation. If the server still does not start, check that the path points to the executable itself, not to the folder or the downloaded archive.

### Server Stays Old After an Update

An earlier failed update could replace `version.txt` while leaving the old executable in place. This caused "Already up to date" to appear even when the server lacked newer features, such as inferred amount hints.

A development build that answers `--version` without a release number caused the same message. The manager now treats an unreadable version from the auto-downloaded binary as a reason to install the latest release.

Update the extension, then run **HLedger: Install/Update Language Server** again. Update checks read the auto-downloaded executable's `--version` output, and the installer records the new version only after replacing the binary. A custom executable configured through `hledger.lsp.path` must still be updated separately.

### GitHub Rate Limit Errors

**Symptoms:** "GitHub API rate limit exceeded" when installing/updating

**Cause:** GitHub limits unauthenticated API requests to 60/hour per IP address.

**Solutions:**

1. **Wait and retry:** Error message shows when limit resets
2. **Disable auto-update checks:**
   ```json
   "hledger.lsp.checkForUpdates": false
   ```
3. **Manual installation:** Download from GitHub releases directly (see above)
4. **Corporate networks:** If behind NAT/proxy sharing IP with many users, consider manual installation

### LSP Crashes

**Symptoms:** Features stop working mid-session

**Solutions:**

1. Run: `Ctrl+Shift+P` → "HLedger: Restart Language Server"
2. Check Output panel for crash details
3. Report persistent crashes with reproduction steps

The status bar reflects the real server state: if the server process exits, the extension notices and the status stops reporting "Running". The extension does not restart a server that keeps crashing on its own - use the restart command.

---

## Import Issues

### Amounts or Dates Look Wrong After an Import

**Symptoms:** The wrong column was imported as the amount, or dates came out day/month swapped

**Solutions:**

1. Check the generated header comment: it lists the detected column types and any warnings. A column whose header is not recognized is typed from its values, and a column headed `Amount` always keeps the amount type.
2. Digit runs of 12 or more characters (card, account, or reference numbers) are never treated as amounts. If a genuinely numeric column is being ignored, rename its header to `Amount` or `Sum`.
3. For dates, the import warns when it cannot tell day-first from month-first. Set `hledger.import.dateFormat` explicitly (for example `MM-DD-YYYY` for US dashed dates) to remove the guess.
4. European amounts such as `1,234` need `hledger.import.decimalSeparatorHint` set to `comma` when the comma is a decimal mark.

### Some Rows Were Skipped

**Symptoms:** "N rows skipped" in the import summary, or fewer transactions than expected

**Solutions:**

1. Rows with a zero amount are skipped on purpose: a zero carries no sign, so the account cannot be inferred from it.
2. A row whose debit and credit cells are both empty is skipped; a placeholder such as `-` or `N/A` counts as empty.
3. Read the warnings listed at the top of the generated file - each names the source line number.

### The Imported File Does Not Open in hledger

**Symptoms:** hledger reports a parse error in a generated journal

**Solutions:**

1. Update to the latest extension version. Payee text is normalized before it is written (line breaks and `;`/`|` are replaced), because a transaction header cannot contain a line break and a `;` would start a comment.
2. If a payee contains characters you need preserved verbatim, fix the cell in the CSV before importing.
3. If the error persists, report it with the failing CSV row.

---

## Known Issues

### Unicode Characters

**Issue:** Some Unicode characters (Cyrillic, Asian) may display incorrectly in formatting

**Workaround:** Disable auto-formatting for affected files

### Multi-line Directives

**Issue:** Complex multi-line commodity directives may not parse correctly

**Status:** Known limitation, tracked in issue tracker

### Large Include Depth

**Issue:** Include nesting beyond configured limit (default: 50 levels, configurable up to 100 via `hledger.limits.maxIncludeDepth`)

**Workaround:** Flatten include hierarchy or increase the limit in settings

**Security:** Include directives are validated to prevent path traversal attacks. Includes cannot escape workspace boundaries or access system directories.

---

## Getting Help

**Before Asking:**

1. Check this troubleshooting guide
2. Search [existing issues](https://github.com/juev/hledger-vscode/issues)
3. Try with minimal configuration (disable other extensions)

**When Reporting Issues:**
Include:

- VS Code version
- Extension version
- Operating system
- Sample journal file (minimal reproduction)
- Error messages from Output panel

**Support Channels:**

- [GitHub Issues](https://github.com/juev/hledger-vscode/issues) - Bug reports
- [GitHub Discussions](https://github.com/juev/hledger-vscode/discussions) - Questions
- [hledger Community](https://hledger.org/support.html) - General hledger help

---

**Last Updated:** 2025-01-24

// Turns the output of the linters and compilers `staged check` runs into places in files. No vscode import, so plain Node can test it.

/** @typedef {{path: string, tool: string, ok: boolean, diagnostics: string[]}} Check one entry of `staged check --json` */
/** @typedef {{path: string, line: number, column: number, message: string, severity: 'error' | 'warning' | 'info', tool: string}} Problem 1-based place */

// path:line[:column]: message — ruff, flake8, mypy, clang, javac, swiftc and biome. A path has an extension.
const COLON = /^(\S.*?\.\w+):(\d+):(?:(\d+)(?::|\s|$))?\s*(.*)$/;
// path(line,column): message — tsc.
const PARENS = /^(\S.*?\.\w+)\((\d+),(\d+)\):\s*(.*)$/;
// "  --> path:line:column" under its message — ruff's full output.
const ARROW = /^\s*-->\s+(.+?):(\d+):(\d+)$/;
// "  line:column  error  message" under a line with only the path — eslint.
const INDENTED = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.*)$/;

/**
 * @param {string} message
 * @returns {Problem['severity']}
 */
const severityOf = (message) => (/^\s*(fatal )?error\b/i.test(message) ? 'error' : /^\s*warning\b/i.test(message) ? 'warning'
  : /^\s*note\b/i.test(message) ? 'info' : 'error');

/**
 * The problems of failed checks. Output nothing was recognised in becomes one problem with all of it, so it is never lost.
 * @param {Check[]} checks
 * @returns {Problem[]}
 */
function readProblems(checks) {
  return checks.filter((check) => !check.ok).flatMap((check) => {
    /** @type {Problem[]} */
    const found = [];
    /**
     * @param {string} path
     * @param {string | number} line
     * @param {string | number} column
     * @param {string} message
     * @param {Problem['severity']} [severity]
     */
    const add = (path, line, column, message, severity = severityOf(message)) => found.push({
      path: path.replace(/^\.\//, ''), line: Math.max(1, Number(line)), column: Math.max(1, Number(column)), message, severity, tool: check.tool,
    });
    const text = check.diagnostics.join('\n');
    let [previous, heading] = ['', check.path];
    for (const line of text.split(/\r?\n/)) {
      const [parens, arrow, indented, colon] = [PARENS, ARROW, INDENTED, COLON].map((pattern) => pattern.exec(line));
      const marked = /^\s*[×✖⚠!]\s+(.*)$/.exec(line);
      if (parens) add(parens[1], parens[2], parens[3], parens[4]);
      else if (arrow) add(arrow[1], arrow[2], arrow[3], previous);
      else if (indented) add(heading, indented[1], indented[2], indented[4].replace(/\s{2,}/g, '  '), indented[3] === 'warning' ? 'warning' : 'error');
      else if (colon) add(colon[1], colon[2], colon[3] || 1, colon[4].replace(/\s*━+$/, ''));
      // Biome puts the message on its own line below the place and the rule.
      else if (marked && found.length && check.tool === 'biome') found[found.length - 1].message = `${marked[1]} (${found[found.length - 1].message})`;
      else if (/^\S+\.\w+$/.test(line)) heading = line;
      if (line.trim()) previous = line.trim();
    }
    if (!found.length) add(check.path, 1, 1, text.trim() || `${check.tool} failed without a message.`);
    // Linters repeat what the syntax check already said about a line; the same text twice helps nobody.
    return found.filter((item, index) => found.findIndex((other) => other.path === item.path && other.line === item.line
      && other.message === item.message) === index);
  });
}

module.exports = { readProblems };

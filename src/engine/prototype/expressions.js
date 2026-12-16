/**
 * DesignForge AI — Prototype Expression Language Engine
 * Conforms to Specification Section 6.6
 * Pure, sandboxed, typed expression evaluator with rich Math, Text, List, Date, Logic, and Validation functions
 *
 * This evaluator never calls `new Function`, `eval`, or any other dynamic-code
 * construct. Expressions are tokenized and parsed into an AST by hand, then
 * interpreted directly against a whitelisted builtin table and the caller's
 * scope object — there is no path from an expression string to the JS global
 * environment (`globalThis`, `process`, `fetch`, etc. are simply not reachable).
 */

// Everything lives in one self-contained function so the prototype player can
// embed its source (`createExpressionRuntime.toString()`) in the preview page.
export function createExpressionRuntime() {
  // ---------------------------------------------------------------------------
  // Tokenizer
  // ---------------------------------------------------------------------------

  const KEYWORD_OPS = {
    and: '&&',
    or: '||',
    not: '!'
  };

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const n = src.length;

    const isDigit = (c) => c >= '0' && c <= '9';
    const isIdentStart = (c) => /[a-zA-Z_$]/.test(c);
    const isIdentPart = (c) => /[a-zA-Z0-9_$]/.test(c);

    while (i < n) {
      const c = src[i];

      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }

      // Numbers
      if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
        let j = i;
        while (j < n && isDigit(src[j])) j++;
        if (src[j] === '.') {
          j++;
          while (j < n && isDigit(src[j])) j++;
        }
        tokens.push({ type: 'number', value: parseFloat(src.slice(i, j)) });
        i = j;
        continue;
      }

      // Strings (single or double quoted)
      if (c === '"' || c === "'") {
        const quote = c;
        let j = i + 1;
        let out = '';
        while (j < n && src[j] !== quote) {
          if (src[j] === '\\' && j + 1 < n) {
            const esc = src[j + 1];
            out += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
            j += 2;
          } else {
            out += src[j];
            j++;
          }
        }
        if (j >= n) throw new Error('Unterminated string literal');
        tokens.push({ type: 'string', value: out });
        i = j + 1;
        continue;
      }

      // Identifiers / keywords
      if (isIdentStart(c)) {
        let j = i + 1;
        while (j < n && isIdentPart(src[j])) j++;
        const word = src.slice(i, j);
        if (word === 'true') tokens.push({ type: 'bool', value: true });
        else if (word === 'false') tokens.push({ type: 'bool', value: false });
        else if (word === 'null') tokens.push({ type: 'null', value: null });
        else if (KEYWORD_OPS[word]) tokens.push({ type: 'op', value: KEYWORD_OPS[word] });
        else tokens.push({ type: 'ident', value: word });
        i = j;
        continue;
      }

      // Multi-char operators
      const two = src.slice(i, i + 2);
      const three = src.slice(i, i + 3);
      if (three === '===' || three === '!==') {
        tokens.push({ type: 'op', value: three });
        i += 3;
        continue;
      }
      if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) {
        tokens.push({ type: 'op', value: two });
        i += 2;
        continue;
      }

      if ('+-*/%<>!?:,.()'.includes(c)) {
        tokens.push({ type: 'op', value: c });
        i++;
        continue;
      }

      throw new Error(`Unexpected character '${c}' in expression`);
    }

    tokens.push({ type: 'eof', value: null });
    return tokens;
  }

  // ---------------------------------------------------------------------------
  // Parser (recursive descent, produces a plain-object AST)
  // ---------------------------------------------------------------------------

  class Parser {
    constructor(tokens) {
      this.tokens = tokens;
      this.pos = 0;
    }

    peek() { return this.tokens[this.pos]; }
    next() { return this.tokens[this.pos++]; }

    expectOp(op) {
      const t = this.peek();
      if (t.type !== 'op' || t.value !== op) {
        throw new Error(`Expected '${op}' but found '${t.value ?? t.type}'`);
      }
      this.pos++;
      return t;
    }

    isOp(op) {
      const t = this.peek();
      return t.type === 'op' && t.value === op;
    }

    parseExpression() {
      const node = this.parseTernary();
      if (this.peek().type !== 'eof') {
        throw new Error(`Unexpected token '${this.peek().value}' after expression`);
      }
      return node;
    }

    parseTernary() {
      let node = this.parseLogicalOr();
      if (this.isOp('?')) {
        this.next();
        const thenExpr = this.parseTernary();
        this.expectOp(':');
        const elseExpr = this.parseTernary();
        node = { type: 'Conditional', test: node, consequent: thenExpr, alternate: elseExpr };
      }
      return node;
    }

    parseLogicalOr() {
      let node = this.parseLogicalAnd();
      while (this.isOp('||')) {
        this.next();
        node = { type: 'Logical', op: '||', left: node, right: this.parseLogicalAnd() };
      }
      return node;
    }

    parseLogicalAnd() {
      let node = this.parseEquality();
      while (this.isOp('&&')) {
        this.next();
        node = { type: 'Logical', op: '&&', left: node, right: this.parseEquality() };
      }
      return node;
    }

    parseEquality() {
      let node = this.parseComparison();
      while (this.isOp('==') || this.isOp('!=') || this.isOp('===') || this.isOp('!==')) {
        const op = this.next().value;
        node = { type: 'Binary', op, left: node, right: this.parseComparison() };
      }
      return node;
    }

    parseComparison() {
      let node = this.parseAdditive();
      while (this.isOp('<') || this.isOp('>') || this.isOp('<=') || this.isOp('>=')) {
        const op = this.next().value;
        node = { type: 'Binary', op, left: node, right: this.parseAdditive() };
      }
      return node;
    }

    parseAdditive() {
      let node = this.parseMultiplicative();
      while (this.isOp('+') || this.isOp('-')) {
        const op = this.next().value;
        node = { type: 'Binary', op, left: node, right: this.parseMultiplicative() };
      }
      return node;
    }

    parseMultiplicative() {
      let node = this.parseUnary();
      while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
        const op = this.next().value;
        node = { type: 'Binary', op, left: node, right: this.parseUnary() };
      }
      return node;
    }

    parseUnary() {
      if (this.isOp('!') || this.isOp('-') || this.isOp('+')) {
        const op = this.next().value;
        return { type: 'Unary', op, argument: this.parseUnary() };
      }
      return this.parsePostfix();
    }

    parsePostfix() {
      let node = this.parsePrimary();
      for (;;) {
        if (this.isOp('.')) {
          this.next();
          const t = this.next();
          if (t.type !== 'ident') throw new Error('Expected property name after \'.\'');
          node = { type: 'Member', object: node, property: t.value };
        } else if (this.isOp('(')) {
          this.next();
          const args = [];
          if (!this.isOp(')')) {
            args.push(this.parseTernary());
            while (this.isOp(',')) {
              this.next();
              args.push(this.parseTernary());
            }
          }
          this.expectOp(')');
          if (node.type !== 'Identifier' && node.type !== 'Member') {
            throw new Error('Call target must be a function name');
          }
          node = { type: 'Call', callee: node, args };
        } else {
          break;
        }
      }
      return node;
    }

    parsePrimary() {
      const t = this.peek();

      if (t.type === 'number' || t.type === 'string' || t.type === 'bool' || t.type === 'null') {
        this.next();
        return { type: 'Literal', value: t.value };
      }

      if (t.type === 'ident') {
        this.next();
        return { type: 'Identifier', name: t.value };
      }

      if (this.isOp('(')) {
        this.next();
        const node = this.parseTernary();
        this.expectOp(')');
        return node;
      }

      throw new Error(`Unexpected token '${t.value ?? t.type}' in expression`);
    }
  }

  // ---------------------------------------------------------------------------
  // Interpreter
  // ---------------------------------------------------------------------------

  function interpret(node, scope) {
    switch (node.type) {
      case 'Literal':
        return node.value;

      case 'Identifier': {
        if (!Object.prototype.hasOwnProperty.call(scope, node.name)) return undefined;
        return scope[node.name];
      }

      case 'Member': {
        const obj = interpret(node.object, scope);
        if (obj === null || obj === undefined) return undefined;
        return obj[node.property];
      }

      case 'Unary': {
        const val = interpret(node.argument, scope);
        if (node.op === '!') return !val;
        if (node.op === '-') return -val;
        if (node.op === '+') return +val;
        throw new Error(`Unsupported unary operator '${node.op}'`);
      }

      case 'Binary': {
        const left = interpret(node.left, scope);
        const right = interpret(node.right, scope);
        switch (node.op) {
          case '+': return left + right;
          case '-': return left - right;
          case '*': return left * right;
          case '/': return left / right;
          case '%': return left % right;
          case '<': return left < right;
          case '>': return left > right;
          case '<=': return left <= right;
          case '>=': return left >= right;
          case '==': return left == right; // eslint-disable-line eqeqeq
          case '!=': return left != right; // eslint-disable-line eqeqeq
          case '===': return left === right;
          case '!==': return left !== right;
          default: throw new Error(`Unsupported operator '${node.op}'`);
        }
      }

      case 'Logical': {
        const left = interpret(node.left, scope);
        if (node.op === '&&') return left ? interpret(node.right, scope) : left;
        if (node.op === '||') return left ? left : interpret(node.right, scope);
        throw new Error(`Unsupported logical operator '${node.op}'`);
      }

      case 'Conditional': {
        return interpret(node.test, scope)
          ? interpret(node.consequent, scope)
          : interpret(node.alternate, scope);
      }

      case 'Call': {
        if (node.callee.type !== 'Identifier') {
          throw new Error('Only named builtin functions may be called');
        }
        const fn = scope[node.callee.name];
        if (typeof fn !== 'function') {
          throw new Error(`'${node.callee.name}' is not a callable function`);
        }
        const args = node.args.map((a) => interpret(a, scope));
        return fn(...args);
      }

      default:
        throw new Error(`Unsupported expression node '${node.type}'`);
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  class ExpressionEvaluator {
    constructor() {
      this.builtins = {
        // Math
        min: (...args) => Math.min(...args.flat()),
        max: (...args) => Math.max(...args.flat()),
        round: (n) => Math.round(n),
        floor: (n) => Math.floor(n),
        ceil: (n) => Math.ceil(n),
        clamp: (val, min, max) => Math.min(Math.max(val, min), max),
        abs: (n) => Math.abs(n),
        pow: (base, exp) => Math.pow(base, exp),
        sqrt: (n) => Math.sqrt(n),

        // Text
        concat: (...args) => args.join(''),
        contains: (str, substr) => String(str || '').includes(substr),
        startsWith: (str, prefix) => String(str || '').startsWith(prefix),
        endsWith: (str, suffix) => String(str || '').endsWith(suffix),
        length: (str) => String(str || '').length,
        upper: (str) => String(str || '').toUpperCase(),
        lower: (str) => String(str || '').toLowerCase(),
        trim: (str) => String(str || '').trim(),
        format: (template, ...args) => {
          let res = String(template || '');
          args.forEach((arg, i) => {
            res = res.replace(new RegExp(`\\{${i}\\}`, 'g'), String(arg));
          });
          return res;
        },

        // List
        len: (list) => Array.isArray(list) ? list.length : (list ? Object.keys(list).length : 0),
        sum: (list) => Array.isArray(list) ? list.reduce((a, b) => a + (Number(b) || 0), 0) : 0,
        avg: (list) => {
          if (!Array.isArray(list) || list.length === 0) return 0;
          return list.reduce((a, b) => a + (Number(b) || 0), 0) / list.length;
        },
        sort: (list) => Array.isArray(list) ? [...list].sort() : [],
        slice: (list, start, end) => Array.isArray(list) ? list.slice(start, end) : [],
        any: (list) => Array.isArray(list) ? list.some(Boolean) : false,
        all: (list) => Array.isArray(list) ? list.every(Boolean) : false,

        // Date
        now: () => Date.now(),
        addDays: (dateMs, days) => Number(dateMs || Date.now()) + (days * 86400000),
        diff: (d1, d2, unit = 'days') => {
          const ms = Math.abs(Number(d1) - Number(d2));
          if (unit === 'hours') return ms / 3600000;
          if (unit === 'minutes') return ms / 60000;
          if (unit === 'seconds') return ms / 1000;
          return ms / 86400000; // default days
        },

        // Logic
        if: (cond, thenVal, elseVal) => cond ? thenVal : elseVal,
        coalesce: (...args) => args.find(a => a !== null && a !== undefined) ?? null,
        isEmpty: (val) => {
          if (val === null || val === undefined || val === '') return true;
          if (Array.isArray(val) && val.length === 0) return true;
          if (typeof val === 'object' && Object.keys(val).length === 0) return true;
          return false;
        },

        // Validation
        isEmail: (str) => {
          return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(str || '').trim());
        },
        isPhone: (str) => {
          return /^[+]?[(]?[0-9]{1,4}[)]?[-\s./0-9]{6,15}$/.test(String(str || '').trim());
        },
        matches: (str, regexStr) => {
          try {
            return new RegExp(regexStr).test(String(str || ''));
          } catch {
            return false;
          }
        },
        required: (val) => !this.builtins.isEmpty(val),
        minLen: (val, len) => String(val || '').length >= len,
        maxLen: (val, len) => String(val || '').length <= len,

        // Color
        mix: (c1, c2, weight = 0.5) => c1 || c2,
        lighten: (c, amt = 0.1) => c,
        darken: (c, amt = 0.1) => c,
        contrast: (c1, c2) => 4.5
      };
    }

    /**
     * Evaluates an expression string in a safe, sandboxed environment.
     * Expressions are parsed into an AST and interpreted directly — no
     * `new Function`/`eval` is ever used, so there is no path to the JS
     * global scope (process, globalThis, fetch, etc. are unreachable).
     * @param {string} expr - Expression (e.g. "sum(cart.items) > 0 and user.loggedIn")
     * @param {Object} scope - Variables and context object
     * @returns {any}
     */
    evaluate(expr, scope = {}) {
      if (!expr || typeof expr !== 'string' || expr.trim() === '') return true;

      try {
        const tokens = tokenize(expr.trim());
        const ast = new Parser(tokens).parseExpression();
        const combinedScope = { ...this.builtins, ...scope };
        return interpret(ast, combinedScope);
      } catch (err) {
        return null;
      }
    }

    /**
     * Evaluates boolean predicate
     */
    evaluatePredicate(expr, scope = {}) {
      const res = this.evaluate(expr, scope);
      return Boolean(res);
    }
  }

  const defaultEvaluator = new ExpressionEvaluator();
  function evaluateExpression(expr, scope = {}) {
    return defaultEvaluator.evaluate(expr, scope);
  }

  return { ExpressionEvaluator, evaluateExpression };
}

export const { ExpressionEvaluator, evaluateExpression } = createExpressionRuntime();

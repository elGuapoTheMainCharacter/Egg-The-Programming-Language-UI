// ---------- Parser ----------
function skipSpace(string) {
  // Skip whitespace AND comments (# to end of line)
  const match = string.match(/^(\s|#.*)*/);
  return string.slice(match[0].length);
}

function parseExpression(program) {
  program = skipSpace(program);
  let match, expr;
  if ((match = /^"((?:[^"\\]|\\.)*)"/.exec(program))) {
    const text = match[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    expr = { type: "value", value: text };
  } else if ((match = /^-?\d+(\.\d+)?\b/.exec(program))) {
    expr = { type: "value", value: Number(match[0]) };
  } else if ((match = /^[^\s(),#"]+/.exec(program))) {
    expr = { type: "word", name: match[0] };
  } else {
    throw new SyntaxError("Unexpected syntax near: " + program.slice(0, 20));
  }
  return parseApply(expr, program.slice(match[0].length));
}

function parseApply(expr, program) {
  program = skipSpace(program);
  if (program[0] != "(") return { expr, rest: program };

  program = skipSpace(program.slice(1));
  expr = { type: "apply", operator: expr, args: [] };
  while (program[0] != ")") {
    if (program.length == 0) throw new SyntaxError("Missing ')'");
    const arg = parseExpression(program);
    expr.args.push(arg.expr);
    program = skipSpace(arg.rest);
    if (program[0] == ",") program = skipSpace(program.slice(1));
    else if (program[0] != ")") throw new SyntaxError("Expected ',' or ')'");
  }
  return parseApply(expr, program.slice(1));
}

function parse(program) {
  const { expr, rest } = parseExpression(program);
  if (skipSpace(rest).length > 0) {
    throw new SyntaxError("Unexpected text after program. Wrap several statements in do(...)");
  }
  return expr;
}

// ---------- Evaluator ----------
const MAX_STEPS = 100000; // stops infinite loops from freezing the browser
let steps = 0;

const specialForms = Object.create(null);

function evaluate(expr, scope) {
  if (++steps > MAX_STEPS) throw new Error("Program ran too long (possible infinite loop)");

  if (expr.type == "value") return expr.value;

  if (expr.type == "word") {
    if (expr.name in scope) return scope[expr.name];
    throw new ReferenceError(`Undefined binding: ${expr.name}`);
  }

  const { operator, args } = expr;
  if (operator.type == "word" && operator.name in specialForms) {
    return specialForms[operator.name](args, scope);
  }
  const op = evaluate(operator, scope);
  if (typeof op != "function") throw new TypeError("Tried to call something that is not a function");
  return op(...args.map((arg) => evaluate(arg, scope)));
}

function checkArgs(name, args, count) {
  if (args.length != count) throw new SyntaxError(`${name} needs ${count} arguments, got ${args.length}`);
}

specialForms.if = (args, scope) => {
  if (args.length != 2 && args.length != 3) throw new SyntaxError("if needs 2 or 3 arguments");
  if (evaluate(args[0], scope) !== false) return evaluate(args[1], scope);
  return args.length == 3 ? evaluate(args[2], scope) : false;
};

specialForms.while = (args, scope) => {
  checkArgs("while", args, 2);
  while (evaluate(args[0], scope) !== false) evaluate(args[1], scope);
  return false; // Egg has no undefined
};

specialForms.do = (args, scope) => {
  let value = false;
  for (const arg of args) value = evaluate(arg, scope);
  return value;
};

specialForms.define = (args, scope) => {
  checkArgs("define", args, 2);
  if (args[0].type != "word") throw new SyntaxError("define needs a name first");
  const value = evaluate(args[1], scope);
  scope[args[0].name] = value;
  return value;
};

// set changes an EXISTING binding, looking outward through scopes
specialForms.set = (args, scope) => {
  checkArgs("set", args, 2);
  if (args[0].type != "word") throw new SyntaxError("set needs a name first");
  const name = args[0].name;
  const value = evaluate(args[1], scope);
  for (let s = scope; s; s = Object.getPrototypeOf(s)) {
    if (Object.prototype.hasOwnProperty.call(s, name)) {
      s[name] = value;
      return value;
    }
  }
  throw new ReferenceError(`set: '${name}' was never defined`);
};

specialForms.fun = (args, scope) => {
  if (!args.length) throw new SyntaxError("fun needs a body");
  const body = args[args.length - 1];
  const params = args.slice(0, -1).map((p) => {
    if (p.type != "word") throw new SyntaxError("Parameter names must be words");
    return p.name;
  });
  return function (...values) {
    if (values.length != params.length) throw new TypeError(`Function expects ${params.length} arguments`);
    const local = Object.create(scope);
    params.forEach((p, i) => (local[p] = values[i]));
    return evaluate(body, local);
  };
};

// and / or only evaluate the second part when needed
specialForms.and = (args, scope) => {
  checkArgs("and", args, 2);
  return evaluate(args[0], scope) !== false && evaluate(args[1], scope) !== false;
};
specialForms.or = (args, scope) => {
  checkArgs("or", args, 2);
  return evaluate(args[0], scope) !== false || evaluate(args[1], scope) !== false;
};

// ---------- Built-ins ----------
const topScope = Object.create(null);
topScope.true = true;
topScope.false = false;

const ops = {
  "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b,
  "/": (a, b) => { if (b === 0) throw new RangeError("Division by zero"); return a / b; },
  "%": (a, b) => a % b,
  "==": (a, b) => a === b, "!=": (a, b) => a !== b,
  "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b
};
Object.assign(topScope, ops);

topScope.not = (a) => a === false;
topScope.print = (...values) => {
  write(values.map(format).join(" "));
  return values[values.length - 1] ?? false;
};

// Arrays
topScope.array = (...values) => values;
topScope.length = (x) => x.length;
topScope.element = (arr, i) => {
  if (i < 0 || i >= arr.length) throw new RangeError(`Index ${i} out of range`);
  return arr[i];
};
topScope.push = (arr, value) => { arr.push(value); return arr; };

// Strings and maths
topScope.join = (...parts) => parts.map(format).join("");
topScope.upper = (s) => String(s).toUpperCase();
topScope.lower = (s) => String(s).toLowerCase();
topScope.sqrt = Math.sqrt;
topScope.floor = Math.floor;
topScope.round = Math.round;
topScope.abs = Math.abs;
topScope.max = Math.max;
topScope.min = Math.min;
topScope.random = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

function format(value) {
  if (Array.isArray(value)) return "[" + value.map(format).join(", ") + "]";
  if (typeof value == "function") return "<function>";
  return String(value);
}

function run(program) {
  steps = 0;
  return evaluate(parse(program), Object.create(topScope));
}

// ---------- UI ----------
const codeInput = document.getElementById("code-input");
const outputDiv = document.getElementById("output");

function write(text, kind = "") {
  const line = document.createElement("div");
  line.className = "line " + kind;
  line.textContent = text;
  outputDiv.appendChild(line);
}

function runCode() {
  outputDiv.innerHTML = "";
  try {
    const result = run(codeInput.value);
    write("Result: " + format(result), "result");
  } catch (error) {
    write(`${error.name}: ${error.message}`, "error");
  }
}

const examples = {
  hello: `print("Hello, Egg!")`,
  sum: `# Add the numbers 1 to 10
do(
  define(total, 0),
  define(count, 1),
  while(<=(count, 10),
    do(
      set(total, +(total, count)),
      set(count, +(count, 1)))),
  print("Total:", total)
)`,
  factorial: `do(
  define(factorial, fun(n,
    if(<=(n, 1), 1, *(n, factorial(-(n, 1)))))),
  print(factorial(5))
)`,
  arrays: `do(
  define(marks, array(72, 85, 64)),
  push(marks, 90),
  define(i, 0),
  define(sum, 0),
  while(<(i, length(marks)),
    do(set(sum, +(sum, element(marks, i))), set(i, +(i, 1)))),
  print(join("Average: ", /(sum, length(marks))))
)`,
  fizzbuzz: `do(
  define(i, 1),
  while(<=(i, 15),
    do(
      if(==(%(i, 15), 0), print("FizzBuzz"),
        if(==(%(i, 3), 0), print("Fizz"),
          if(==(%(i, 5), 0), print("Buzz"), print(i)))),
      set(i, +(i, 1))))
)`
};

document.getElementById("run-button").addEventListener("click", runCode);
document.getElementById("clear-button").addEventListener("click", () => (outputDiv.innerHTML = ""));
document.getElementById("example-select").addEventListener("change", (e) => {
  if (examples[e.target.value]) codeInput.value = examples[e.target.value];
});
codeInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key == "Enter") runCode();
  if (e.key == "Tab") {
    e.preventDefault();
    codeInput.setRangeText("  ", codeInput.selectionStart, codeInput.selectionEnd, "end");
  }
});
codeInput.value = examples.hello;

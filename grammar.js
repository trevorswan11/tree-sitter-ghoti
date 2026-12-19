const PREC = {
  ASSIGN: 1,
  RANGE: 2,
  OR: 3,
  AND: 4,
  COMPARE: 5,
  BW_OR: 6,
  BW_XOR: 7,
  BW_AND: 8,
  SHIFT: 9,
  ADD: 10,
  MUL: 11,
  UNARY: 12,
  CALL: 13,
  FIELD: 14,
};

module.exports = grammar({
  name: "ghoti",

  extras: ($) => [/\s/, $.comment, $.doc_comment, $.module_doc_comment],

  word: ($) => $.identifier,

  conflicts: ($) => [
    [$._expression, $.capture],
    [$.decl_statement, $._expression],
    [$._expression, $._pattern],
    [$.initializer_expression, $.aggregate_pattern],
    [$._expression, $.bound_pattern],
    [$._expression, $._bound_range_end],
    [$._expression, $.variant_pattern],
    [$._expression, $.aggregate_pattern],
    [$._expression, $.deref_pattern],
    [$._expression, $._capture_value],
    [$.impl_statement, $.impl_type],
    [$._named_type, $.array_expression],
    [$._named_type, $._expression],
    // In a type position `T:` continues a `where` item, never a label; kept dynamic so `T.x`/`T(x)` stay reachable
    [$._named_type, $.labeled_expression],
    [$._named_type, $.impl_function_type, $._expression],
    [$.labeled_statement, $._named_type, $.labeled_expression],
    [$._type_if, $.parenthesized_expression, $.if_expression],
    [$._type_if_branch, $._expression],
    [$._type, $._expression],
    [$._array_element, $._expression],
    [$.expression_statement, $._expression, $._if_branch],
    [$.expression_statement, $._if_branch],
    [$.initializer_expression, $._if_branch],
    [$.extern_modifier, $.struct_expression, $.union_expression, $.tuple_type],
    [$._expression, $.labeled_expression],
    // `dyn F()` ahead of a `:` may be a `where` item's subject or a `dyn Fn(): R`
    [$.dyn_function_type, $.dyn_assoc_bindings],
    [$.labeled_statement, $._expression, $.labeled_expression],
    [$._expression, $.expression_statement],
    [$.modified_type, $.pointer_type],
    [$.primitive_type, $.opaque_expression],
    [$.modified_type, $.reference_type],
    [$.block, $.asm_expression],
    [$.function_type, $._fn_header],
    [$._field_cfg_body, $._member_cfg_body],
    [$._enumerator_cfg_body, $._member_cfg_body],
    [$.cfg_statement],
    [$.function_expression],
    [$.dyn_type, $._expression],
    [$.impl_function_type, $._expression],
    [$.impl_function_type, $.bound_type, $._expression],
    [$.bound_type, $._expression],
    [$._named_type, $.function_expression],
    [$._named_type, $._expression, $.function_expression],
    [$._expression, $.function_expression],
    [$._value, $.initializer_expression],
    [$.initializer_expression, $._break_value],
    [$.decl_statement, $._if_branch],
    [$.dyn_assoc_bindings, $.impl_function_type],
    [$.impl_statement, $._bound],
    [$._named_type, $.bound_type, $._expression],
    [$._named_type, $.impl_function_type, $.bound_type, $._expression],
    [$.parenthesized_expression, $.if_expression],
    // Postfix `x++` and infix `a ++ b` part at what follows the `++`
    [$.update_expression, $.binary_expression],
    [$.comptime_expression, $.update_expression, $.binary_expression],
    [$.comptime_expression, $.update_expression, $.binary_expression, $._if_branch],
    [$.update_expression, $.dereference_expression, $.binary_expression],
    [$.unary_expression, $.update_expression, $.binary_expression],
    [$.update_expression, $.address_of_expression, $.binary_expression],
    [$.update_expression, $.reference_expression, $.binary_expression],
    [$._if_branch, $._arm_branch],
    [$.parameter],
    [$.return_statement, $._return_value],
    [$.continue_statement, $._continue_value],
    [$.break_statement, $._break_value],
  ],

  rules: {
    source_file: ($) => seq(optional($.file_cfg), repeat($._statement)),

    // `@cfg(pred);` first in a file gates everything after it
    file_cfg: ($) => seq($.cfg_predicate, ";"),

    // `//!` (module doc) and `///` (doc) are re-tagged variants of a plain `//` comment; all
    // three share a prefix so ties are broken by precedence (mirrors lexer.cc's classify_comment).
    comment: (_) => token(prec(1, seq("//", /[^\n]*/))),
    doc_comment: (_) => token(prec(2, seq("///", /[^\n]*/))),
    module_doc_comment: (_) => token(prec(3, seq("//!", /[^\n]*/))),

    // ---------------------------------------------------------------- statements

    _statement: ($) =>
      choice(
        $.decl_statement,
        $.import_statement,
        $.defer_statement,
        $.errdefer_statement,
        $.break_statement,
        $.continue_statement,
        $.return_statement,
        $.yield_statement,
        $.discard_statement,
        $.test_statement,
        $.impl_statement,
        $.cfg_statement,
        $.labeled_statement,
        $.expression_statement,
      ),

    block: ($) => seq("{", repeat($._statement), "}"),

    labeled_statement: ($) =>
      seq(field("label", $.identifier), ":", choice($.block, $._expression), ";"),

    // `@cfg(pred) <body> [else @cfg(pred) <body>]* [else <body>]?`, usable anywhere a
    // statement can appear.
    cfg_predicate: ($) => seq("@cfg", "(", field("predicate", $._expression), ")"),

    _cfg_body: ($) => $._statement,

    cfg_statement: ($) =>
      prec.right(
        seq(
          $.cfg_predicate,
          field("consequence", $._cfg_body),
          repeat(seq("else", $.cfg_predicate, field("consequence", $._cfg_body))),
          optional(seq("else", field("alternate", $._cfg_body))),
        ),
      ),

    _decl_modifier: ($) =>
      choice(
        "pub",
        $.extern_modifier,
        $.export_modifier,
        "threadlocal",
        "weak",
      ),

    // `@[name, name(args...), ...]` ahead of a declaration, field, interface method, or
    // function literal; a trailing comma asks the formatter to keep it on its own line.
    attribute_list: ($) => seq("@[", sepBy1(",", $.attribute), optional(","), "]"),

    attribute: ($) => seq(field("name", $.identifier), optional($.arguments)),

    // `extern` / `extern("lib")` / `extern("lib", "sym")`
    extern_modifier: ($) =>
      seq(
        "extern",
        optional(
          seq(
            "(",
            field("target", $.string_literal),
            optional(seq(",", field("link_name", $.string_literal))),
            ")",
          ),
        ),
      ),

    // `export` / `export("sym")`
    export_modifier: ($) =>
      seq("export", optional(seq("(", field("link_name", $.string_literal), ")"))),

    decl_statement: ($) =>
      seq(
        optional(field("attributes", $.attribute_list)),
        repeat($._decl_modifier),
        // `comptime let mut` is the one compile-time-mutable form, and only a local
        field("kind", choice("const", "let", seq("let", "mut"), seq("comptime", "let", "mut"))),
        field("name", choice($.identifier, $.variant_pattern, $.aggregate_pattern)),
        optional(seq(":", field("type", $._type))),
        optional(seq("=", field("value", $._value))),
        choice(
          ";",
          // `let .ok(|v|) = r else |e| { return e; }`: a block ends the declaration like an `if`
          prec.right(1, seq($._let_else, field("alternate", $.block), optional(";"))),
          // `let .some = x else return 0;`: a bare jump leaves the `;` to the declaration
          seq($._let_else, field("alternate", choice($._if_branch, $._jump_value)), ";"),
        ),
      ),
    _let_else: ($) => seq("else", optional(seq("|", field("residual", $.capture), "|"))),

    // A value slot that may also hold a type with no expression spelling, e.g.
    // `const Bytes = []u8;`, `const Any = &dyn Writer;`, or `return [n]T;`. Where both readings
    // parse (`^i32`), the expression wins.
    _value: ($) =>
      choice(
        $._expression,
        prec.dynamic(-1, prec(-1, $.array_type)),
        prec.dynamic(-1, $.pointer_type),
        prec.dynamic(-1, $.reference_type),
        $.dyn_type,
        $.dyn_function_type,
        // A bodyless `fn(...): R` is a function type, which is a value as well
        $.function_type,
      ),

    // `import c "header.h" as name;` reads a C header, the word before the file naming its language.
    // `@[link("name")]` before it names the library the header's declarations are linked from
    import_statement: ($) =>
      seq(
        optional(field("attributes", $.attribute_list)),
        optional("pub"),
        "import",
        choice(
          seq(field("language", $.identifier), field("path", $.string_literal)),
          field("path", choice($.string_literal, $.identifier)),
        ),
        optional(seq("as", field("alias", $.identifier))),
        ";",
      ),

    // `_ = expr;`: evaluates `expr` and discards the result (silences an unused-value error).
    discard_statement: ($) => seq("_", "=", field("value", $._expression), ";"),

    defer_statement: ($) => seq("defer", field("body", $._statement_body)),

    // `errdefer <stmt>` / `errdefer |err| <stmt>` (any capture, `|.{ .code = |c| }|` too): deferred
    // cleanup that only runs on the error-propagation edge (a `?` unwrap).
    errdefer_statement: ($) =>
      seq(
        "errdefer",
        optional(seq("|", field("capture", $.capture), "|")),
        field("body", $._statement_body),
      ),
    break_statement: ($) =>
      seq("break", optional(seq(":", field("label", $.identifier))), optional($._expression), ";"),
    continue_statement: ($) =>
      seq("continue", optional(seq(":", field("label", $.identifier))), ";"),
    return_statement: ($) => seq("return", optional($._value), ";"),

    // `yield x;` hands `x` to a `gen fn`'s caller
    yield_statement: ($) => seq("yield", field("value", $._expression), ";"),

    // `test`, `test "what"`, `test Allocator.free`, or `test Allocator.free "what"`
    test_statement: ($) =>
      seq(
        "test",
        optional(field("subject", $.test_subject)),
        optional(field("description", $.string_literal)),
        field("body", $.block),
      ),

    // The identifier a test is about, which may name a member: `Allocator.free`
    test_subject: ($) => seq($.identifier, repeat(seq(".", $._member_name))),

    // `impl I for T { ... }` / `impl T { ... }` / `impl(P: type, ...) [I for] T { ... }`
    // A pure statement, no trailing `;`, like `test { ... }`.
    impl_statement: ($) =>
      seq(
        // `@[testing]` / `@[cfg(...)]` keep or drop the whole impl
        optional(field("attributes", $.attribute_list)),
        "impl",
        optional($.impl_parameters),
        field("type", $._type),
        optional(seq("for", field("target", $._type))),
        optional(field("where", $.where_clause)),
        field("body", $.impl_body),
      ),

    // `where T: A + B, (condition)`: an interface list a type must implement, or a
    // compile-time `bool`, on a generic function or an impl
    where_clause: ($) => seq("where", sepBy1(",", $.where_item)),

    // A type a bound can name: a parameter, a type built from one, or `@TypeOf(x)`
    _where_subject: ($) =>
      choice(
        $.pointer_type,
        $.reference_type,
        $.array_type,
        $.primitive_type,
        $.dot_expression,
        $.call_expression,
        $.builtin_call_expression,
        prec(1, $.identifier),
      ),

    where_item: ($) =>
      choice(
        // `Ts...: I` bounds every element of a pack
        seq(
          field("subject", $._where_subject),
          optional(field("pack", "...")),
          ":",
          sepByPlus(field("interface", $._bound)),
        ),
        prec(2, seq("(", field("condition", $._expression), ")")),
      ),

    impl_parameters: ($) => seq("(", sepBy(",", $.impl_parameter), optional(","), ")"),

    // `T: type`, or `Ts: type...` as the last, a pack its target spreads
    impl_parameter: ($) =>
      seq(
        optional("comptime"),
        field("name", $.identifier),
        ":",
        field("type", $._type),
        optional(field("pack", "...")),
      ),

    impl_body: ($) => seq("{", repeat($._member), "}"),

    _statement_body: ($) => $._statement,

    expression_statement: ($) =>
      choice(
        seq($._expression, ";"),
        $.if_expression,
        $.match_expression,
        $.for_expression,
        $.while_expression,
        $.do_while_expression,
        $.loop_expression,
        $.labeled_expression,
        $.comptime_expression,
        $.block,
      ),

    // ---------------------------------------------------------------- types

    _type: ($) =>
      choice(
        $._named_type,
        $.modified_type, // bare `mut`/`volatile` prefix, e.g. `let mut v: mut volatile i32;`
        // Expressions computing a type at compile time
        alias($._type_if, $.if_expression), // e.g. if (WIDE) i64 else i32
        $.match_expression, // e.g. match (k) { .a => u8, .b => u32 }
        $.index_expression, // e.g. TYPES[0]
      ),

    // A braced branch would read like a statement, so branches stay unbraced
    _type_if_branch: ($) =>
      choice($._named_type, alias($._type_if, $.if_expression), $.index_expression),

    // The types spelled without computing them, which is all an `impl` names
    _named_type: ($) =>
      choice(
        $.pointer_type,
        $.reference_type,
        $.array_type, // also covers slice types `[]T` (empty size)
        $.function_type,
        $.dyn_type,
        $.dyn_function_type,
        $.impl_function_type,
        $.impl_type,
        $.primitive_type,
        // In a type position `T:` continues a `where` item, never a label
        prec.dynamic(1, $.identifier),
        $.dot_expression, // e.g. std.ArrayList, std.os.Errno
        $.call_expression, // e.g. std.ArrayList(u8)
        $.struct_expression,
        $.tuple_type,
        $.union_expression,
        $.enum_expression,
        $.interface_expression,
        $.builtin_call_expression, // e.g. @this()
      ),

    // An array's element: any type but a `mut` one, since an array is as mutable as its path
    _array_element: ($) =>
      choice(
        $._named_type,
        alias($._volatile_type, $.modified_type),
        alias($._type_if, $.if_expression),
        $.match_expression,
        $.index_expression,
      ),

    _volatile_type: ($) => prec.right(seq("volatile", field("inner", $._type))),

    // An `if` in a type position chooses between types, so a following `{` or `= value` is not
    // read into its last branch
    _type_if: ($) =>
      prec.right(
        seq(
          "if",
          optional("comptime"),
          "(",
          field("condition", $._expression),
          ")",
          field("consequence", $._type_if_branch),
          optional(seq("else", field("alternate", $._type_if_branch))),
        ),
      ),

    // Recursive so `mut volatile T` is just two nested modified_types
    // `mut? T` (as in `[]mut? T`) takes the enclosing function's `mut?` mutability
    modified_type: ($) =>
      prec.right(seq(choice(seq("mut", optional("?")), "volatile"), field("inner", $._type))),

    // `^align(n) mut T`: an optional alignment the pointee is only promised
    pointer_type: ($) =>
      prec.right(
        seq(
          "^",
          optional(field("alignment", $.alignment)),
          optional(seq("mut", optional("?"))),
          field("inner", $._type),
        ),
      ),
    alignment: ($) => seq("align", "(", $._expression, ")"),
    reference_type: ($) =>
      prec.right(seq("&", optional(seq("mut", optional("?"))), field("inner", $._type))),
    // `[]T` and `[:0]T` are slices, whose elements may be `mut`; `[N]T` is an array, whose aren't
    array_type: ($) =>
      choice(
        seq(
          "[",
          optional(":0"),
          "]",
          optional(field("alignment", $.alignment)),
          field("inner", $._type),
        ),
        seq(
          "[",
          field("size", $._expression),
          optional(":0"),
          "]",
          optional(field("alignment", $.alignment)),
          field("inner", $._array_element),
        ),
      ),

    // `dyn I` / `dyn mod.I` / `dyn I(Assoc = T, ...)`; wrapped as `&dyn I` / `^dyn I` via
    // reference/pointer types since `dyn` sits where a type normally would.
    // Ahead of a `:`, `dyn I` ends a `where` item's type rather than starting a label
    dyn_type: ($) =>
      prec(
        1,
        seq(
          "dyn",
          field("interface", choice($.identifier, $.dot_expression)),
          optional($.dyn_assoc_bindings),
        ),
      ),

    // `dyn Fn(n: i32): R` is sugar for the erased `fn(n: i32): R`; `Fn` stays a plain identifier so
    // a user `interface Fn` still parses as a `dyn_type`, told apart by `name:` vs `name =`.
    dyn_function_type: ($) =>
      seq(
        "dyn",
        field("name", $.identifier),
        "(",
        sepBy(",", $.parameter),
        optional(","),
        ")",
        optional($.callconv),
        ":",
        field("return_type", $._type),
      ),

    dyn_assoc_bindings: ($) => seq("(", sepBy(",", $.dyn_assoc_binding), optional(","), ")"),

    dyn_assoc_binding: ($) => seq(field("name", $.identifier), "=", field("type", $._type)),

    // `impl Fn(n: i32): R` parameter-position sugar: any callable with exactly that signature,
    // where `auto` deduces from the argument
    impl_function_type: ($) =>
      seq(
        "impl",
        field("name", $.identifier),
        "(",
        sepBy(",", $.parameter),
        optional(","),
        ")",
        optional($.callconv),
        ":",
        field("return_type", $._type),
      ),

    // `impl I` / `impl (A + B)` in a parameter or return type
    impl_type: ($) =>
      seq("impl", choice($._bound, seq("(", sepByPlus($._bound), ")"))),

    // What an `impl` or `where` bound names: an interface, `I(Name = T)` pinning associated types
    _bound: ($) => choice($.bound_type, $._type),

    bound_type: ($) =>
      prec.dynamic(
        1,
        seq(field("interface", choice($.identifier, $.dot_expression)), $.dyn_assoc_bindings),
      ),

    // Optional `callconv(.name)` between a function header's `)` and its return type.
    callconv: ($) => seq("callconv", "(", field("convention", $.calling_convention), ")"),

    calling_convention: (_) =>
      seq(".", choice("auto", "c", "sysv", "win64", "stdcall", "fastcall", "aapcs", "winapi")),

    // Every non-variadic parameter must be named (`fn(x: i32, done: ^bool): void`), not bare
    // types; the return type is mandatory. `extern fn` is the thin, C-ABI code pointer.
    function_type: ($) =>
      seq(
        optional("extern"),
        "fn",
        "(",
        sepBy(",", choice($.parameter, "...")),
        optional(","),
        ")",
        optional($.callconv),
        ":",
        field("return_type", $._type),
      ),

    primitive_type: ($) =>
      choice(
        $._sized_integer_type,
        "isize",
        "usize",
        // The C ABI's types, sized for the target
        "c_char",
        "c_short",
        "c_ushort",
        "c_int",
        "c_uint",
        "c_long",
        "c_ulong",
        "c_longlong",
        "c_ulonglong",
        "c_longdouble",
        "c_va_list",
        "f16",
        "f32",
        "f64",
        "f80",
        "f128",
        "comptime_int",
        "comptime_float",
        "bool",
        "void",
        "type",
        "auto",
        "opaque",
        "noreturn",
      ),

    // Arbitrary-width integers: `u123`, `i3343`, etc. (width 1..65535, no leading zero).
    _sized_integer_type: (_) => token(prec(2, /[iu][1-9][0-9]*/)),

    // ---------------------------------------------------------------- expressions

    _expression: ($) =>
      choice(
        $.identifier,
        $.integer_literal,
        $.float_literal,
        $.string_literal,
        $.multiline_string_literal,
        $.char_literal,
        $.boolean_literal,
        $.undefined_literal,
        $.unreachable_literal,
        $.nullptr_literal,
        $.builtin_call_expression,
        $.cfg_value_call,
        $.call_expression,
        $.index_expression,
        $.dot_expression,
        $.implicit_access_expression,
        $.initializer_expression,
        $.array_expression,
        $.unary_expression,
        $.update_expression,
        $.dereference_expression,
        $.reference_expression,
        $.address_of_expression,
        $.binary_expression,
        $.assignment_expression,
        $.range_expression,
        $.unwrap_expression,
        $.with_expression,
        $.function_expression,
        $.struct_expression,
        $.opaque_expression,
        $.tuple_type,
        $.union_expression,
        $.enum_expression,
        $.interface_expression,
        $.asm_expression,
        $.if_expression,
        $.match_expression,
        $.for_expression,
        $.while_expression,
        $.do_while_expression,
        $.loop_expression,
        $.labeled_expression,
        $.comptime_expression,
        $.block,
        $.parenthesized_expression,
      ),

    // `comptime { ... }` / `comptime label: { ... }`: a compile-time-evaluated block usable as
    // a statement or, labeled, as a `break`-able value expression. `comptime <expr>` forces one
    // expression to be evaluated at compile time and binds like a prefix operator.
    comptime_expression: ($) =>
      choice(
        prec(
          PREC.FIELD + 1,
          seq("comptime", optional(seq(field("label", $.identifier), ":")), field("body", $.block)),
        ),
        prec(PREC.UNARY, seq("comptime", field("operand", $._expression))),
      ),

    // `@cfgValue(pred)` or `@cfgValue(pred, ... => val, ..., _ => fallback)`. `@cfgValue` lexes as its
    // own token, so the plain form has to be spelled out here too
    cfg_value_call: ($) =>
      seq(
        field("function", alias("@cfgValue", $.builtin_identifier)),
        "(",
        choice(field("predicate", $._expression), sepBy1(",", $.cfg_guard_arm)),
        optional(","),
        ")",
      ),

    // Taken when any predicate holds; a trailing comma before `=>` keeps one predicate per line
    cfg_guard_arm: ($) =>
      seq(
        choice(
          field("predicate", "_"),
          seq(field("predicate", sepBy1(",", $._expression)), optional(",")),
        ),
        "=>",
        field("value", $._expression),
      ),

    labeled_expression: ($) =>
      prec.right(
        seq(
          field("label", $.identifier),
          ":",
          field(
            "body",
            choice(
              $.block,
              $.loop_expression,
              $.for_expression,
              $.while_expression,
              $.do_while_expression,
            ),
          ),
        ),
      ),

    parenthesized_expression: ($) => seq("(", $._expression, ")"),

    underscore: (_) => "_",
    boolean_literal: (_) => choice("true", "false"),
    undefined_literal: (_) => "undefined",
    unreachable_literal: (_) => "unreachable",
    nullptr_literal: (_) => "nullptr",

    // Lexeme shape mirrors lexer.cc's read_number(): digits (with optional 0x/0b/0o prefix),
    // optional `.` fraction, optional exponent, optional suffix. A suffix is triggered by one of
    // `uUiIzZlLfF` and then greedily consumes `[A-Za-z0-9]*`; widths are now arbitrary
    // (`u123`, `i3343`, `uz`) rather than the old fixed `u`/`l`/`ul` set (though `l`/`L` lexes as
    // a (now-rejected) suffix shape too, since the lexer doesn't validate it). A suffix starting
    // `f`/`F` -- or a `.` fraction, or an exponent -- makes the literal a float instead.
    integer_literal: (_) =>
      token(
        choice(
          seq(/0[xX][0-9a-fA-F_]+/, optional(seq(/[uUiIzZlL]/, /[A-Za-z0-9]*/))),
          seq(/0[bB][01_]+/, optional(seq(/[uUiIzZlL]/, /[A-Za-z0-9]*/))),
          seq(/0[oO][0-7_]+/, optional(seq(/[uUiIzZlL]/, /[A-Za-z0-9]*/))),
          seq(/[0-9][0-9_]*/, optional(seq(/[uUiIzZlL]/, /[A-Za-z0-9]*/))),
        ),
      ),

    // Float suffix is `f`/`F` + width digits (`f32`, `f64`, `f16`, `f128`, `f80`); a bare
    // `f`-suffixed integer (no `.`) is also a float, as is an exponent with no `.`. Hex floats
    // (`0x1.8p3`, `0x1p-4`, `0xA.8`) take a decimal `p` exponent, and since `f` is a hex digit
    // their suffix can only follow that exponent.
    float_literal: (_) =>
      token(
        choice(
          seq(
            /0[xX][0-9a-fA-F][0-9a-fA-F_]*/,
            ".",
            /[0-9a-fA-F][0-9a-fA-F_]*/,
            optional(seq(/[pP][+-]?[0-9][0-9_]*/, optional(seq(/[uUiIzZlLfF]/, /[A-Za-z0-9]*/)))),
          ),
          seq(
            /0[xX][0-9a-fA-F][0-9a-fA-F_]*/,
            /[pP][+-]?[0-9][0-9_]*/,
            optional(seq(/[uUiIzZlLfF]/, /[A-Za-z0-9]*/)),
          ),
          seq(
            /[0-9][0-9_]*/,
            ".",
            /[0-9][0-9_]*/,
            optional(/[eE][+-]?[0-9]+/),
            optional(seq(/[uUiIzZlLfF]/, /[A-Za-z0-9]*/)),
          ),
          seq(/[0-9][0-9_]*/, /[eE][+-]?[0-9]+/, optional(seq(/[uUiIzZlLfF]/, /[A-Za-z0-9]*/))),
          seq(/[0-9][0-9_]*/, seq(/[fF]/, /[A-Za-z0-9]*/)),
        ),
      ),

    // Escapes are their own nodes so highlighting can tell them apart from the text
    string_literal: ($) =>
      seq('"', repeat(choice($._string_content, $.escape_sequence)), token.immediate('"')),

    // Outranks the comment tokens, which are extras and so valid here too: lexical precedence
    // beats match length, so `"//a"` stays a string instead of a comment running to the line's end
    _string_content: (_) => token.immediate(prec(4, /[^"\\\n]+/)),

    // `\n`-style escapes, `\xHH` for one byte, and `\u{H...}` for a Unicode scalar value
    escape_sequence: (_) =>
      token.immediate(
        seq("\\", choice(/[nrt\\'"0]/, /x[0-9A-Fa-f]{2}/, /u\{[0-9A-Fa-f]{1,6}\}/)),
      ),

    // A `\\`-prefixed line, optionally continued by further `\\`-prefixed lines. Continuation
    // markers may be indented; the leading indentation and marker are not part of the value.
    multiline_string_literal: (_) =>
      token(
        seq(
          "\\\\",
          /[^\n]*/,
          repeat(seq("\n", /[ \t]*/, "\\\\", /[^\n]*/)),
        ),
      ),

    // One code point or one escape
    char_literal: (_) =>
      token(
        seq(
          "'",
          choice(
            /[^'\\\n\r]/,
            seq("\\", choice(/[nrt\\'"0]/, /x[0-9A-Fa-f]{2}/, /u\{[0-9A-Fa-f]{1,6}\}/)),
          ),
          "'",
        ),
      ),

    // A bare word, or a raw identifier `@"..."` letting any text (including reserved keywords)
    // stand in for a name.
    identifier: (_) =>
      token(
        choice(
          /[A-Za-z_][A-Za-z0-9_]*/,
          seq(
            '@"',
            repeat(
              choice(
                /[^"\\\n\r]/,
                seq("\\", choice(/[nrt\\'"0]/, /x[0-9A-Fa-f]{2}/, /u\{[0-9A-Fa-f]{1,6}\}/)),
              ),
            ),
            '"',
          ),
        ),
      ),

    // Right after `.` a keyword is a name: `.weak`, `x.type`
    _member_name: ($) =>
      choice(
        $.identifier,
        alias(
          choice(
            "fn",
            "let",
            "const",
            "comptime",
            "struct",
            "enum",
            "union",
            "true",
            "false",
            "if",
            "else",
            "do",
            "match",
            "return",
            "defer",
            "errdefer",
            "loop",
            "for",
            "while",
            "continue",
            "break",
            "import",
            "bool",
            "void",
            "type",
            "auto",
            "opaque",
            "as",
            "pub",
            "extern",
            "export",
            "threadlocal",
            "weak",
            "callconv",
            "volatile",
            "mut",
            "packed",
            "noreturn",
            "nullptr",
            "test",
            "impl",
            "interface",
            "dyn",
            "asm",
            "undefined",
            "unreachable",
            "yield",
          ),
          $.identifier,
        ),
      ),

    builtin_call_expression: ($) =>
      seq(field("function", alias(/@[A-Za-z_][A-Za-z0-9_]*/, $.builtin_identifier)), $.arguments),

    arguments: ($) =>
      seq("(", sepBy(",", choice($._expression, $._type, $.pack_expansion)), optional(","), ")"),

    // `f(rest...)`: forwards a parameter pack in place, one per call argument.
    pack_expansion: ($) => seq(field("value", $._expression), "..."),

    call_expression: ($) =>
      prec(PREC.CALL, seq(field("function", $._expression), field("arguments", $.arguments))),

    index_expression: ($) =>
      prec(PREC.CALL, seq(field("array", $._expression), "[", field("index", $._expression), "]")),

    dot_expression: ($) =>
      prec(
        PREC.FIELD,
        // `x.await` polls the future `x`
        seq(
          field("object", $._expression),
          ".",
          field("member", choice($._member_name, $.element_index, "await")),
        ),
      ),

    // A tuple element's index, `t.0`: plain decimal digits, so `t.0.1` is two accesses
    element_index: (_) => token(/0|[1-9][0-9]*/),

    implicit_access_expression: ($) => prec(PREC.FIELD, seq(".", field("member", $._member_name))),

    initializer_expression: ($) =>
      choice(
        // Anonymous `.{ .a = 1 }` -- the leading `.` has no member, must not be confused with
        // implicit_access_expression's own `.member` shorthand
        seq(".", "{", sepBy(",", $._initializer_item), optional(","), "}"),
        seq(field("type", $._expression), "{", sepBy(",", $._initializer_item), optional(","), "}"),
      ),

    // Named `.field = value`, positional `value` (array-style / `Alias{ a, b, c }`), or a spread
    // `value...` listing each value of a pack or tuple.
    _initializer_item: ($) => choice($.field_initializer, $._expression, $.pack_expansion),

    // Precedence above PREC.FIELD so `.name =` shifts into a field initializer instead of
    // reducing `.name` as a standalone implicit_access_expression first.
    field_initializer: ($) =>
      prec(PREC.FIELD + 1, seq(".", field("name", $._member_name), "=", field("value", $._expression))),

    array_expression: ($) =>
      seq(field("array_type", $.array_type), "{", sepBy(",", $._expression), optional(","), "}"),

    unary_expression: ($) =>
      prec(PREC.UNARY, seq(field("operator", choice("!", "~", "-", "-%", "+")), field("operand", $._expression))),

    // `++x` / `--x` and `x++` / `x--`: `x += 1` / `x -= 1`
    update_expression: ($) =>
      choice(
        prec(PREC.UNARY, seq(field("operator", choice("++", "--")), field("operand", $._expression))),
        prec.left(PREC.CALL, seq(field("operand", $._expression), field("operator", choice("++", "--")))),
      ),

    dereference_expression: ($) => prec(PREC.UNARY, seq("*", field("operand", $._expression))),
    reference_expression: ($) =>
      prec(PREC.UNARY, seq("&", optional(seq("mut", optional("?"))), field("operand", $._expression))),
    address_of_expression: ($) =>
      prec(PREC.UNARY, seq("^", optional(seq("mut", optional("?"))), field("operand", $._expression))),

    // Postfix `?` / `!` unwrap operators for `Result` / `Optional`.
    unwrap_expression: ($) =>
      prec.left(PREC.CALL, seq(field("operand", $._expression), field("operator", choice("?", "!")))),

    // `p with .{ .x = 3 }`: a copy of `p` with fields replaced, as tight as a call. `with` is a
    // name everywhere else
    with_expression: ($) =>
      prec.left(
        PREC.CALL,
        seq(
          field("base", $._expression),
          "with",
          field("overrides", alias($._with_overrides, $.initializer_expression)),
        ),
      ),

    _with_overrides: ($) => seq(".", "{", sepBy(",", $._initializer_item), optional(","), "}"),

    binary_expression: ($) => {
      const table = [
        [PREC.OR, "or"],
        [PREC.AND, "and"],
        [PREC.COMPARE, choice("<", "<=", ">", ">=", "==", "!=")],
        [PREC.BW_OR, "|"],
        [PREC.BW_XOR, "^"],
        [PREC.BW_AND, "&"],
        [PREC.SHIFT, choice("<<", ">>", "<<%", "<<|")],
        // `||` merges error sets, as in `const E = ParseError || enum { missing };`
        [PREC.ADD, choice("+", "-", "+%", "-%", "+|", "-|", "++", "||")],
        [PREC.MUL, choice("*", "/", "%", "*%", "*|")],
      ];
      // Types compare too (`T == []u8`), including the ones with no expression spelling
      const operand = (precedence) =>
        precedence === PREC.COMPARE ? choice($._expression, prec.dynamic(-1, $.array_type)) : $._expression;
      return choice(
        ...table.map(([precedence, operator]) =>
          prec.left(
            precedence,
            seq(
              field("left", operand(precedence)),
              field("operator", operator),
              field("right", operand(precedence)),
            ),
          ),
        ),
      );
    },

    assignment_expression: ($) =>
      prec.right(
        PREC.ASSIGN,
        seq(
          field("left", $._expression),
          field(
            "operator",
            choice(
              "=",
              "+=",
              "+%=",
              "+|=",
              "-=",
              "-%=",
              "-|=",
              "*=",
              "*%=",
              "*|=",
              "/=",
              "%=",
              "&=",
              "|=",
              "^=",
              "<<=",
              "<<%=",
              "<<|=",
              ">>=",
              "~=",
            ),
          ),
          field("right", $._expression),
        ),
      ),

    // All four combinations of optional start/end: `..`, `..hi`, `..=hi`, `lo..`, `lo..=hi`.
    range_expression: ($) =>
      prec.left(
        PREC.RANGE,
        choice(
          seq(
            field("start", $._expression),
            field("operator", choice("..", "..=")),
            optional(field("end", $._expression)),
          ),
          seq(field("operator", choice("..", "..=")), optional(field("end", $._expression))),
        ),
      ),

    // -------------------------------------------------------------- functions

    // `self`, `&mut self`, ... or with its type spelled out: `self: ^mut Rng`
    self_parameter: ($) =>
      choice(
        seq(optional(choice("mut", "&", "^", seq("&", "mut", optional("?")), seq("^", "mut", optional("?")))), choice("self", "this")),
        seq(choice("self", "this"), ":", field("type", $._type)),
      ),

    // `x: T`, an untyped pack `rest...`, a typed pack `r: T...` or `comptime Ts: type...`, a bound
    // pack `rest: impl I...`, `comptime n: T`, or a defaulted `x: T = value`.
    parameter: ($) =>
      seq(
        optional("comptime"),
        field("name", $.identifier),
        choice(
          seq(
            ":",
            field("type", $._type),
            choice(
              optional(prec.dynamic(1, field("pack", "..."))),
              seq("=", field("default", $._expression)),
            ),
          ),
          field("pack", "..."),
        ),
      ),

    // Shared header: `(self?, params..., ...?) callconv(.x)? : return_type?`
    _fn_header: ($) =>
      seq(
        "(",
        optional(seq($.self_parameter, optional(","))),
        sepBy(",", $.parameter),
        optional(seq(optional(","), "...")),
        optional(","),
        ")",
        optional($.callconv),
        ":",
        field("return_type", $._type),
      ),

    // A bodyless `fn(...): T` is a function-typed value (e.g. usable as a `T: type` argument,
    // an interface method's signature, or a plain function-pointer-typed const). Prefer
    // consuming a trailing `{ ... }` as the body whenever one is present.
    function_expression: ($) =>
      choice(
        seq(
          optional(field("attributes", $.attribute_list)),
          // `async fn`, `gen fn` or `async gen fn`: `async` and `gen` are names unless `fn` follows
          optional(seq(
            field("kind", alias($.identifier, $.function_kind)),
            optional(field("kind", alias($.identifier, $.function_kind))),
          )),
          "fn",
          $._fn_header,
          optional(field("where", $.where_clause)),
          optional(field("captures", $.closure_captures)),
          field("body", $.block),
        ),
      ),

    // `|x, mut y, &z, &mut w, n = e|`: how a closure takes each name it lists
    closure_captures: ($) => seq("|", sepBy1(",", $.closure_capture), optional(","), "|"),
    closure_capture: ($) =>
      seq(
        optional(field("mode", choice("mut", "&", seq("&", "mut")))),
        field("name", $.identifier),
        optional(seq("=", field("value", $._capture_value))),
      ),
    // A capture's value stops before the `|` that closes the clause
    _capture_value: ($) =>
      choice(
        $.identifier,
        $.integer_literal,
        $.float_literal,
        $.string_literal,
        $.char_literal,
        $.boolean_literal,
        $.dot_expression,
        $.call_expression,
        $.index_expression,
        $.implicit_access_expression,
        $.initializer_expression,
        $.array_expression,
        $.parenthesized_expression,
        alias($._capture_binary, $.binary_expression),
      ),
    _capture_binary: ($) =>
      prec.left(
        PREC.ADD,
        seq(
          field("left", $._capture_value),
          field("operator", choice("+", "-", "*", "/", "%", "<<", ">>", "&", "^")),
          field("right", $._capture_value),
        ),
      ),

    // -------------------------------------------------------------- struct/union/enum

    _member: ($) => choice($.decl_statement, $.import_statement),

    // `@cfg(pred) <one member or { member* }> [else @cfg(...) ...]* [else ...]?`
    member_cfg_group: ($) =>
      seq(
        $.cfg_predicate,
        field("consequence", $._member_cfg_body),
        repeat(seq("else", $.cfg_predicate, field("consequence", $._member_cfg_body))),
        optional(seq("else", field("alternate", $._member_cfg_body))),
      ),
    _member_cfg_body: ($) => choice($._member, seq("{", repeat($._member), "}")),

    field_declaration: ($) =>
      seq(
        optional(field("attributes", $.attribute_list)),
        optional("pub"),
        field("name", $.identifier),
        ":",
        field("type", $._type),
        optional(seq("=", field("default", $._expression))),
      ),

    // `@cfg(pred) <one field or { field, ... }> [else @cfg(...) ...]* [else ...]?`
    field_cfg_group: ($) =>
      seq(
        $.cfg_predicate,
        field("consequence", $._field_cfg_body),
        repeat(seq("else", $.cfg_predicate, field("consequence", $._field_cfg_body))),
        optional(seq("else", field("alternate", $._field_cfg_body))),
      ),
    _field_cfg_body: ($) =>
      choice(
        $.field_declaration,
        seq("{", sepBy(",", $.field_declaration), optional(","), "}"),
      ),

    _struct_body: ($) =>
      seq(
        "{",
        cfgList($.field_declaration, $.field_cfg_group),
        repeat(choice($._member, $.member_cfg_group, $.test_statement)),
        "}",
      ),

    _aggregate_modifiers: ($) => repeat1(choice("extern", "packed")),

    // `opaque { ... }` declares a sizeless type of members, spelled only as a value
    opaque_expression: ($) =>
      prec.dynamic(
        1,
        seq("opaque", "{", repeat(choice($._member, $.member_cfg_group, $.test_statement)), "}"),
      ),

    // `packed struct(u8)` names its backing integer
    struct_expression: ($) =>
      seq(
        optional($._aggregate_modifiers),
        "struct",
        optional(seq("(", field("backing", $._type), ")")),
        $._struct_body,
      ),

    // `struct { T0, T1 }`: a struct body of bare types is a tuple, whose last element may spread a
    // pack of types, `struct { H, Ts... }`
    tuple_type: ($) =>
      seq(
        optional($._aggregate_modifiers),
        "struct",
        "{",
        sepBy1(",", field("element", $._type)),
        optional(field("spread", "...")),
        optional(","),
        "}",
      ),

    // `union(enum)` / `union(MyEnum)` / `union(void)` name the tag; `extern` has none, and
    // `packed union(u8)` names its backing integer in the same place
    union_expression: ($) =>
      seq(
        optional($._aggregate_modifiers),
        "union",
        optional(seq("(", field("tag", choice(alias("enum", $.inferred_tag), $._type)), ")")),
        $._struct_body,
      ),

    enumerator: ($) => seq(field("name", $.identifier), optional(seq("=", field("value", $._expression)))),

    // `@cfg(pred) <one enumerator/_ or { ..., ... }> [else @cfg(...) ...]* [else ...]?`
    enumerator_cfg_group: ($) =>
      seq(
        $.cfg_predicate,
        field("consequence", $._enumerator_cfg_body),
        repeat(seq("else", $.cfg_predicate, field("consequence", $._enumerator_cfg_body))),
        optional(seq("else", field("alternate", $._enumerator_cfg_body))),
      ),
    _enumerator_cfg_body: ($) =>
      choice(
        $.enumerator,
        seq("{", sepBy(",", choice($.enumerator, "_")), optional(","), "}"),
      ),

    enum_expression: ($) =>
      seq(
        "enum",
        optional(seq(":", field("underlying", $._type))),
        "{",
        cfgList(choice($.enumerator, "_"), $.enumerator_cfg_group),
        repeat(choice($._member, $.member_cfg_group, $.test_statement)),
        "}",
      ),

    // -------------------------------------------------------------- interfaces

    // `const W = interface { ... }`: required methods, default methods, associated types,
    // and associated consts. `interface : A + B { ... }` requires implementers to implement
    // `A` and `B` too.
    interface_expression: ($) =>
      seq(
        "interface",
        optional($.interface_requirements),
        "{",
        repeat($._interface_member),
        "}",
      ),

    interface_requirements: ($) => seq(":", sepByPlus($._type)),

    _interface_member: ($) =>
      choice($.interface_method, $.associated_type, $.associated_const),

    // Bodyless (`;`) is a required method; with a body it's a default method.
    // Bodyless is a required method; with a body it's a default method -- either way the member
    // ends with a mandatory `;`, same as any other decl-shaped interface member.
    interface_method: ($) =>
      seq(
        optional(field("attributes", $.attribute_list)),
        optional("pub"),
        "const",
        field("name", $.identifier),
        "=",
        optional(seq(
          field("kind", alias($.identifier, $.function_kind)),
          optional(field("kind", alias($.identifier, $.function_kind))),
        )),
        "fn",
        $._fn_header,
        optional(field("body", $.block)),
        ";",
      ),

    // `Name: type;` (required) or `Name: type = Default;` (defaulted)
    associated_type: ($) =>
      seq(field("name", $.identifier), ":", "type", optional(seq("=", field("default", $._type))), ";"),

    // `const N: T;` (required) or `const N: T = expr;` (defaulted)
    associated_const: ($) =>
      seq(
        "const",
        field("name", $.identifier),
        ":",
        field("type", $._type),
        optional(seq("=", field("value", $._expression))),
        ";",
      ),

    // -------------------------------------------------------------- inline assembly

    asm_expression: ($) =>
      seq("asm", optional(field("result_type", $._type)), "{", sepBy(",", $.asm_clause), optional(","), "}"),

    asm_clause: ($) =>
      choice(
        seq("template", ":", field("template", choice($.string_literal, $.multiline_string_literal))),
        seq("outputs", ":", field("outputs", $.asm_operand_list)),
        seq("inputs", ":", field("inputs", $.asm_operand_list)),
        seq(
          "clobbers",
          ":",
          "(",
          sepBy(",", field("clobber", $.string_literal)),
          optional(","),
          ")",
        ),
        seq("options", ":", "(", sepBy(",", field("option", $.asm_option)), optional(","), ")"),
      ),

    asm_operand_list: ($) => seq("(", sepBy(",", $.asm_operand), optional(","), ")"),

    // `"=r"(x)` binds the output/input to `x`; `"=r"(_)` discards it (no expression is bound).
    asm_operand: ($) =>
      seq(field("constraint", $.string_literal), "=", field("value", choice($._expression, "_"))),

    asm_option: (_) => choice("volatile", "noreturn", "intel", "att", "align_stack"),

    // -------------------------------------------------------------- control flow

    if_expression: ($) =>
      choice(
        prec.right(
          seq(
            "if",
            optional("comptime"),
            "(",
            field("condition", $._expression),
            ")",
            // `if (opt) |v| ... else |e| ...` unwraps an `Unwrappable` condition
            optional(seq("|", field("payload", $.capture), "|")),
            field("consequence", $._if_branch),
            optional(
              seq(
                "else",
                optional(seq("|", field("residual", $.capture), "|")),
                field("alternate", $._if_branch),
              ),
            ),
          ),
        ),
        // `if comptime a else b`: `a` under compile-time evaluation, `b` at runtime. A `(`
        // right after `comptime` always starts a condition instead.
        prec.right(
          prec.dynamic(
            -1,
            seq(
              "if",
              "comptime",
              field("consequence", $._if_branch),
              optional(seq("else", field("alternate", $._if_branch))),
            ),
          ),
        ),
      ),

    // A branch is a statement (`if (c) { ... }`, `if (c) return x;`) or, in value position, a
    // bare expression (`return if (c) a else b;`)
    // `else if` chains nest directly rather than through an expression statement
    _if_branch: ($) =>
      choice(
        prec.dynamic(1, $.if_expression),
        $._statement_body,
        prec.dynamic(-1, $._expression),
        // `let x = if (c) a else return .none;`, its `;` ending the `let`
        prec.dynamic(-2, $._jump_value),
      ),

    // `return` / `break` / `continue` used as a value (a `match` arm body) take no `;`
    _jump_value: ($) =>
      choice(
        alias($._return_value, $.return_statement),
        alias($._break_value, $.break_statement),
        alias($._continue_value, $.continue_statement),
      ),
    _return_value: ($) => seq("return", optional($._value)),
    _break_value: ($) =>
      seq("break", optional(seq(":", field("label", $.identifier))), optional($._expression)),
    _continue_value: ($) => seq("continue", optional(seq(":", field("label", $.identifier)))),

    // Patterns are restricted (not full expressions) so `|capture|` never collides with the `|`
    // bitwise-or operator
    _pattern: ($) =>
      choice(
        $.identifier,
        $.integer_literal,
        $.float_literal,
        $.string_literal,
        $.char_literal,
        $.boolean_literal,
        $.underscore,
        $.dot_expression,
        $.implicit_access_expression,
        $.call_expression,
        $.index_expression,
        $.array_expression,
        $.function_expression,
        $.dereference_expression,
        $.reference_expression,
        $.address_of_expression,
        $.range_expression,
        $.variant_pattern,
        $.aggregate_pattern,
        $.capture_pattern,
        $.bound_pattern,
        $.deref_pattern,
      ),

    // `&pat` matches through a reference and `^pat` through a pointer, `mut` only reaching a
    // mutable value: `.{ &.some(|v|), ^mut |w| }`
    deref_pattern: ($) =>
      prec.dynamic(
        2,
        seq(
          field("operator", choice("&", "^", seq("&", "mut", optional("?")), seq("^", "mut", optional("?")))),
          field("pattern", choice($.variant_pattern, $.aggregate_pattern, $.capture_pattern, $.deref_pattern, $.underscore, $.implicit_access_expression, $.integer_literal, $.boolean_literal, seq("(", $.range_expression, ")"))),
        ),
      ),

    // `.ok(.some(|v|))`, `Shape.circle(|r|)`
    variant_pattern: ($) =>
      prec.dynamic(
        1,
        seq(
          field("variant", choice($.implicit_access_expression, $.dot_expression, $.identifier)),
          "(",
          field("payload", $._pattern),
          optional(","),
          ")",
        ),
      ),

    // `.{ .x = 0, .y = |y| }`, `.{ |a|, _ }`, `Point{ .x = |x| }`
    aggregate_pattern: ($) =>
      prec.dynamic(
        1,
        seq(
          choice(".", field("type", choice($.identifier, $.dot_expression))),
          "{",
          sepBy(",", choice($.field_pattern, $.field_shorthand_pattern, $._pattern)),
          optional(","),
          "}",
        ),
      ),

    field_pattern: ($) =>
      prec(PREC.FIELD + 1, seq(".", field("name", $._member_name), "=", field("value", $._pattern))),

    // `.|size|` is `.size = |size|`, the capture's modifier included: `.|&mut size|`, `.|mut size|`
    field_shorthand_pattern: ($) =>
      prec(
        PREC.FIELD + 1,
        seq(
          ".",
          "|",
          optional(field("modifier", choice("mut", "&", "^", seq("&", "mut", optional("?")), seq("^", "mut", optional("?"))))),
          field("name", $.identifier),
          "|",
        ),
      ),

    capture_pattern: ($) => seq("|", $.capture, "|"),

    // `.{ .len = 1.. } |raw|`, `.v(_) |u|`, `1..8 |n|`: refine, then bind the whole value
    bound_pattern: ($) =>
      seq(
        field(
          "pattern",
          choice(
            $.variant_pattern,
            $.aggregate_pattern,
            alias($._bound_range, $.range_expression),
            $.integer_literal,
            $.float_literal,
            $.string_literal,
            $.char_literal,
            $.boolean_literal,
            $.implicit_access_expression,
            $.dot_expression,
            $.identifier,
          ),
        ),
        "|",
        $.capture,
        "|",
      ),

    // A range ahead of a capture, whose bounds stop short of the capture's `|`
    _bound_range: ($) =>
      prec.dynamic(
        3,
        seq(
          optional(field("start", $._bound_range_end)),
          field("operator", choice("..", "..=")),
          optional(field("end", $._bound_range_end)),
        ),
      ),
    _bound_range_end: ($) =>
      choice(
        $.integer_literal,
        $.float_literal,
        $.char_literal,
        $.identifier,
        $.dot_expression,
        $.implicit_access_expression,
        $.unary_expression,
      ),

    match_arm: ($) =>
      seq(
        // `unroll |x| => body` is one arm per value the other arms leave
        choice(
          seq("unroll", field("pattern", $.capture_pattern)),
          field("pattern", sepBy1(",", $._pattern)),
        ),
        // A trailing comma before `=>` keeps one pattern per line (`.a, .b, => x`)
        optional(","),
        optional(seq("if", field("guard", $._expression))),
        "=>",
        // A value, so a type expression like `[]T` works as an arm, as in a type-computing match
        field("body", choice($._value, $._jump_value, alias($._arm_if, $.if_expression))),
      ),

    // `.a => if (c) return x,`: an arm's `if` may branch to a jump, which takes no `;` there
    _arm_if: ($) =>
      prec.right(
        seq(
          "if",
          "(",
          field("condition", $._expression),
          ")",
          optional(seq("|", field("payload", $.capture), "|")),
          field("consequence", $._arm_branch),
          optional(
            seq(
              "else",
              optional(seq("|", field("residual", $.capture), "|")),
              field("alternate", $._arm_branch),
            ),
          ),
        ),
      ),
    _arm_branch: ($) =>
      choice($._jump_value, alias($._arm_if, $.if_expression), $._expression),

    match_expression: ($) =>
      seq(
        "match",
        optional("comptime"),
        "(",
        field("matcher", $._expression),
        ")",
        "{",
        sepBy(",", $.match_arm),
        optional(","),
        "}",
      ),

    capture: ($) =>
      choice(
        seq(optional(choice("mut", "&", "^", seq("&", "mut", optional("?")), seq("^", "mut", optional("?")))), choice($.identifier, "_")),
        // `for (points) |.{ .x = |x| }| { ... }`
        $.variant_pattern,
        $.aggregate_pattern,
      ),

    for_expression: ($) =>
      prec.right(
        seq(
          optional("unroll"),
          "for",
          "(",
          sepBy(",", $._expression),
          optional(","),
          ")",
          optional(seq("|", sepBy(",", $.capture), optional(","), "|")),
          // `for (s) |x| .await { ... }` takes each item of a stream as it comes
          optional(field("await", seq(".", "await"))),
          field("body", $.block),
          // In value position the alternate is a bare expression: `blk: for (xs) |x| { ... } else v;`
          optional(seq("else", field("alternate", $._if_branch))),
        ),
      ),

    while_expression: ($) =>
      prec.right(
        seq(
          optional("unroll"),
          "while",
          "(",
          field("condition", $._expression),
          ")",
          optional(seq("|", field("payload", $.capture), "|")),
          optional(seq(":", "(", $._expression, ")")),
          field("body", $.block),
          optional(
            seq(
              "else",
              optional(seq("|", field("residual", $.capture), "|")),
              field("alternate", $._if_branch),
            ),
          ),
        ),
      ),

    do_while_expression: ($) =>
      seq(
        optional("unroll"),
        "do",
        field("body", $.block),
        "while",
        "(",
        field("condition", $._expression),
        ")",
      ),

    loop_expression: ($) => seq(optional("unroll"), "loop", field("body", $.block)),
  },
});

function sepBy(sep, rule) {
  return optional(seq(rule, repeat(seq(sep, rule))));
}

// Comma-separated items with an optional trailing comma, where a `@cfg` group's comma is optional
// since a braced group ends itself: `a: i32, @cfg(x) { b: u8 } c: i32,`
function cfgList(item, group) {
  return seq(repeat(choice(seq(item, ","), seq(group, optional(",")))), optional(item));
}

function sepBy1(sep, rule) {
  return seq(rule, repeat(seq(sep, rule)));
}

function sepByPlus(rule) {
  return seq(rule, repeat(seq("+", rule)));
}

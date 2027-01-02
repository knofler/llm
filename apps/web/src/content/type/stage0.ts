import type { TypeStage } from "./types";

const tutorial = (label: string, path: string) => ({ label, url: `https://docs.python.org/3/${path}` });

export const stage0: TypeStage = {
  n: 0,
  title: "The run box",
  intro: "About six lines, to learn the tool before the subject. You type; Python runs it, here in your browser.",
  given: "",
  steps: [
    {
      id: "sum",
      title: "A line goes in, a value comes out",
      idea: "The box runs exactly one line and shows what it is worth. Everything in this course is built from lines like this.",
      predict: { q: "If the line is a small sum, what will the box show?", options: ["The sum, written out again", "The answer to the sum", "Nothing"], right: 1 },
      task: "Ask Python to add two and three.",
      check: `import ast
if not any(isinstance(x, ast.BinOp) for x in ast.walk(tree)):
    why = "That shows a number, but no sum was done. Let Python do the adding."
elif value != 5:
    why = f"Your line is worth {value!r}. Two and three together should be worth five."`,
      hints: ["A sum is written much as you would write it on paper.", "The plus sign is on the symbol row.", "Outline: ___ + ___"],
      manual: tutorial("Python tutorial: numbers", "tutorial/introduction.html#numbers"),
      shown: "MyArIDI=",
    },
    {
      id: "name",
      title: "Names keep things between lines",
      idea: "A name holds a value until you change it. The memory strip shows every name you have made and what shape it is.",
      predict: { q: "After a line that gives a name to a word, what will the box show?", options: ["The word", "Nothing: it is only stored", "The number of letters"], right: 1 },
      task: "Make a name called text that holds the word banana.",
      makes: ["text"],
      check: `if text != "banana":
    why = f"text holds {text!r}, not the word banana."`,
      hints: ["A word has to be marked as a word, or Python thinks it is a name.", "One equals sign puts a value into a name. Quote marks wrap a word.", 'Outline: ____ = "______"'],
      manual: tutorial("Python tutorial: text", "tutorial/introduction.html#text"),
      shown: "ImFuYW5hYiIgPSB0eGV0",
    },
    {
      id: "count",
      title: "Ask the name a question",
      idea: "Once a value has a name, later lines can use it. Python has small built-in tools that answer questions about a value.",
      predict: { q: "How many letters will Python count in banana?", options: ["3", "5", "6"], right: 2 },
      task: "Ask how long text is.",
      check: `if "text" not in names:
    why = "That does not look at text. Use the name, so the answer follows whatever it holds."
elif value != len(text):
    why = f"Your line is worth {value!r}. The length of text is a different number."`,
      hints: ["There is a built-in tool that measures the length of things.", "Its name is len, and what you measure goes in round brackets.", "Outline: ___(____)"],
      manual: tutorial("Python manual: len", "library/functions.html#len"),
      shown: "KXR4ZXQobmVs",
    },
    {
      id: "bring",
      title: "Bring in the number library",
      idea: "A library is a box of tools someone else wrote. numpy does sums on whole rows of numbers at once, and it is the only library that does sums for you until the very last stage.",
      predict: { q: "What will bringing in a library show?", options: ["A list of its tools", "Nothing: it is only made ready", "The word numpy"], right: 1 },
      task: "Bring in numpy, under the short name np.",
      makes: ["np"],
      check: `if getattr(np, "__name__", "") != "numpy":
    why = "np is there, but it is not numpy."`,
      hints: ["One word brings a library in, another gives it a nickname.", "The two words are import and as.", "Outline: ______ _____ __ np"],
      manual: tutorial("Python tutorial: modules", "tutorial/modules.html"),
      shown: "cG4gc2EgeXBtdW4gdHJvcG1p",
    },
    {
      id: "row",
      title: "A row of numbers, all at once",
      idea: "A model is rows and grids of numbers, and sums done on whole rows at a time.",
      predict: { q: "Take the row 1, 2, 3 and double it. What comes out?", options: ["1, 2, 3, 1, 2, 3", "2, 4, 6", "12"], right: 1 },
      task: "In one line, with no name for it, make a numpy row holding 1, 2 and 3 and double it.",
      check: `import ast
if "array" not in attrs or not any(isinstance(x, ast.BinOp) for x in ast.walk(tree)):
    why = "Make the row with numpy's array tool and let one sum double all of it."
elif getattr(value, "tolist", lambda: None)() != [2, 4, 6]:
    why = f"Your line is worth {value!r}. Doubling the row should give 2, 4, 6."`,
      hints: ["First turn an ordinary list into a numpy row, then do one sum on the row itself.", "The tool is np.array. An ordinary list is written in square brackets.", "Outline: np.______([_, _, _]) * _"],
      manual: { label: "numpy: making arrays", url: "https://numpy.org/doc/stable/user/absolute_beginners.html#how-to-create-a-basic-array" },
      shown: "MiAqICldMyAsMiAsMVsoeWFycmEucG4=",
    },
    {
      id: "noquotes",
      kind: "break",
      expectError: "NameError",
      title: "Break it: forget the quote marks",
      idea: "Break things on purpose. Nothing you run here is kept.",
      predict: { q: "Measure the word banana with no quote marks round it. What happens?", options: ["It answers 6", "It answers 0", "Python stops with an error"], right: 2 },
      task: "Ask for the length of banana, written without quote marks.",
      hints: ["The same tool you used a moment ago.", "Write the bare word inside the brackets.", "Outline: ___(banana)"],
      shown: "KWFuYW5hYihuZWw=",
      after: "Without quote marks banana is read as a name, and no name like that exists. Quote marks are what make it a word.",
    },
  ],
  done: "You can run a line, keep a value under a name, and do one sum on a whole row. That is the whole tool.",
};

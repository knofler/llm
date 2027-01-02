import type { TypeStage } from "./types";

const manual = (label: string, path: string) => ({ label, url: `https://docs.python.org/3/${path}` });

export const stage2: TypeStage = {
  n: 2,
  title: "Letter-to-number book",
  intro: "About six lines. A model can only do sums, so every character needs a number.",
  given: "",
  steps: [
    {
      id: "chars",
      title: "List every different character once",
      idea: "A model can only do sums, so each character needs a number. A sorted list gives each one a steady place.",
      predict: { q: "Roughly how long will the list be for your cleaned text?", options: ["About 26", "About 30 to 60", "Hundreds of thousands"], right: 1 },
      task: "Make a name called chars: every different character of text, once each, sorted.",
      makes: ["chars"],
      check: `if isinstance(chars, (set, frozenset)):
    why = "chars has no fixed order. A character's number would change from run to run."
elif not isinstance(chars, list):
    why = "chars should be a list."
elif len(frozenset(chars)) != len(chars):
    why = f"chars holds {len(chars):,} entries, with repeats."
elif frozenset(chars) != frozenset(text):
    why = "chars and the characters of text are not the same collection."
elif any(a > b for a, b in zip(chars, chars[1:])):
    why = "The characters are all there, but not in order."`,
      hints: ["What kind of collection keeps only one of each thing? And which keeps things in order?", "Look up two built-in tools: set and sorted.", "Outline: chars = ______(___(text))"],
      manual: manual("Python manual: sorted", "library/functions.html#sorted"),
      shown: "KSl0eGV0KHRlcyhkZXRyb3MgPSBzcmFoYw==",
    },
    {
      id: "stoi",
      title: "From character to number",
      idea: "A list finds a character from its number. You also need the other way round: the number from the character, quickly.",
      predict: { q: "The first character in your sorted list gets which number?", options: ["0", "1", "Its keyboard code"], right: 0 },
      task: "Make a name called stoi: a dictionary from each character to its place in chars.",
      makes: ["stoi"],
      check: `if not isinstance(stoi, dict):
    why = "stoi should be a dictionary."
elif len(stoi) != len(chars):
    why = f"stoi has {len(stoi)} entries; there are {len(chars)} characters."
elif any(k not in stoi for k in chars):
    why = "Some characters cannot be looked up. Check which side is which."
elif any(stoi[c] != i for i, c in enumerate(chars)):
    why = "The numbers do not match each character's place in chars."`,
      hints: ["You need each place number together with the character at that place.", "enumerate gives both. Curly brackets with a colon build a dictionary.", "Outline: stoi = {_: _ for _, _ in _________(chars)}"],
      manual: manual("Python manual: enumerate", "library/functions.html#enumerate"),
      shown: "fSlzcmFoYyhldGFyZW11bmUgbmkgYyAsaSByb2YgaSA6Y3sgPSBpb3Rz",
    },
    {
      id: "encode",
      title: "Letters in, numbers out",
      idea: "Now a small tool: hand it text and it hands back the list of numbers.",
      predict: { q: 'How many numbers will "morse" turn into?', options: ["1", "5", "As many as there are characters in chars"], right: 1 },
      task: "Make encode: given some text, it gives the list of numbers for its characters.",
      makes: ["encode"],
      check: `probe = text[:300]
out = encode(probe)
if not isinstance(out, list):
    why = "encode should give back a list."
elif len(out) != len(probe):
    why = f"encode turned {len(probe)} characters into {len(out)} things."
elif any(chars[i] != c for i, c in zip(out, probe)):
    why = "The numbers do not point back at the characters that went in."`,
      hints: ["For every character in the text you are given, look up its number.", "lambda makes a one-line tool; square brackets with a for inside make a list.", "Outline: encode = ______ s: [____[c] for c in s]"],
      manual: manual("Python tutorial: lambda", "tutorial/controlflow.html#lambda-expressions"),
      shown: "XXMgbmkgYyByb2YgXWNbaW90c1sgOnMgYWRibWFsID0gZWRvY25l",
    },
    {
      id: "decode",
      title: "Numbers in, letters out",
      idea: "And the way back, so you can read what a model writes.",
      predict: { q: "What should decode give back for a list of five numbers?", options: ["A list of five characters", "One piece of text, five characters long", "Five separate answers"], right: 1 },
      task: "Make decode: given a list of numbers, it gives back the text.",
      makes: ["decode"],
      check: `probe = text[:300]
out = decode(encode(probe))
if not isinstance(out, str):
    why = "decode should give back one piece of text, not a list."
elif out != probe:
    why = f"Putting {probe[:20]!r} through and back gave {out[:20]!r}."`,
      hints: ["Look each number up in the list, then glue the characters with nothing between.", '"".join(...) again, and chars[i].', 'Outline: decode = ______ ids: "".____(_____[i] for i in ids)'],
      manual: manual("Python manual: str.join", "library/stdtypes.html#str.join"),
      shown: "KXNkaSBuaSBpIHJvZiBdaVtzcmFoYyhuaW9qLiIiIDpzZGkgYWRibWFsID0gZWRvY2Vk",
    },
    {
      id: "round",
      title: "Prove nothing is lost",
      idea: "Text goes in as letters, travels as numbers, and comes back. If it does not come back exactly, nothing built on top can be trusted.",
      predict: { q: 'Send "morse" there and back and compare. What will Python say?', options: ["True", "False", "morse"], right: 0 },
      task: 'In one line, ask whether "morse", turned into numbers and back, equals "morse".',
      check: `if "encode" not in names or "decode" not in names:
    why = "Send the word through both of your tools."
elif value is not True:
    why = f"Your line is worth {value!r}, not True."`,
      hints: ["One tool inside the other, then compare the result with the word.", "Two equals signs ask whether two things are the same.", 'Outline: ______(______("morse")) __ "morse"'],
      shown: "ImVzcm9tIiA9PSApKSJlc3JvbSIoZWRvY25lKGVkb2NlZA==",
    },
    {
      id: "data",
      title: "Turn the whole text into numbers",
      idea: "From here on the model never sees a letter again.",
      predict: { q: "How many numbers will there be?", options: ["One for each different character", "One for each character of text", "One for each word"], right: 1 },
      task: "Make a name called data: a numpy row of the numbers for the whole of text.",
      makes: ["data"],
      check: `if getattr(data, "ndim", None) != 1:
    why = "data should be one numpy row."
elif len(data) != len(text):
    why = f"data has {len(data):,} numbers; text has {len(text):,} characters."
elif data.dtype.kind not in "iu":
    why = "data should hold whole numbers."
elif data[:300].tolist() != encode(text[:300]):
    why = "The numbers do not match the text."`,
      hints: ["Use your tool on all of text, then hand the result to numpy.", "np.array, as in stage 0.", "Outline: data = np._____(______(text))"],
      shown: "KSl0eGV0KGVkb2NuZSh5YXJyYS5wbiA9IGF0YWQ=",
    },
    {
      id: "capital",
      kind: "break",
      expectError: "KeyError",
      title: "Break it: a character it has never seen",
      idea: "Your book only knows what was left after cleaning. Nothing here is kept.",
      predict: { q: 'What happens if you ask for the numbers of "Morse", with a capital M?', options: ["It uses the number for small m", "It skips the M", "Python stops with an error"], right: 2 },
      task: 'Ask for the numbers of "Morse", with a capital M.',
      hints: ["Use your first tool on the word.", "encode, round brackets, the word in quotes.", 'Outline: ______("_____")'],
      shown: "KSJlc3JvTSIoZWRvY25l",
      after: "There is no entry for a capital M. A model cannot read or write anything outside its book.",
    },
  ],
  done: "Text can now go in as numbers and come back out unchanged.",
};

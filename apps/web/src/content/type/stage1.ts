import type { TypeStage } from "./types";

const manual = (label: string, path: string) => ({ label, url: `https://docs.python.org/3/${path}` });

export const stage1: TypeStage = {
  n: 1,
  title: "Get the text",
  intro: "About ten lines. Fetch a few Wikipedia pages the allowed way, then clean them.",
  given: `import json
import time
from urllib.parse import quote
from urllib.request import Request, urlopen

api = "https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&formatversion=2&origin=*"
me = {"User-Agent": "llm-type-it-yourself (https://llm.bluegreyboxes.com)"}
titles = ["Alphabet", "Writing", "Printing press", "Morse code", "Electrical telegraph", "Telephone",
          "Radio", "Abacus", "Calculator", "Ada Lovelace", "Alan Turing", "Claude Shannon"]`,
  givenNote: "api is the address of Wikipedia's own door for programs. me says who is asking: this site's address, and nothing about you. urlopen fetches an address, json.load reads the reply, quote makes a title safe to put in an address.",
  steps: [
    {
      id: "url",
      title: "Build the address of one page",
      idea: "A model learns only from the text you give it. So the first job is to get text, through the door its owner provides, not by copying web pages.",
      predict: { q: "An address cannot hold a space. What will the space in Morse code turn into?", options: ["It is dropped", "A short code such as %20", "An underscore added by Wikipedia"], right: 1 },
      task: "Make a name called url: api, then &titles=, then the title Morse code made safe with quote.",
      makes: ["url"],
      check: `if not isinstance(url, str) or not url.startswith(api):
    why = "url should be text that begins with everything in api."
elif url[len(api):].replace("%20", " ") != "&titles=Morse code":
    why = f"After api, your url goes on with {url[len(api):]!r}."
elif " " in url:
    why = "There is still a bare space in the address."`,
      hints: ["Pieces of text join end to end with one sign.", "The + sign joins text. quote takes the title in round brackets.", 'Outline: url = api + "________" + quote("_____ ____")'],
      manual: manual("Python manual: quote", "library/urllib.parse.html#urllib.parse.quote"),
      shown: "KSJlZG9jIGVzcm9NIihldG91cSArICI9c2VsdGl0JiIgKyBpcGEgPSBscnU=",
    },
    {
      id: "page",
      title: "Ask for it",
      idea: "The reply comes back as data, not as a web page: names and values nested inside one another, with the article text near the bottom.",
      predict: { q: "What kind of thing will page be?", options: ["One long piece of text", "A dictionary: names with values", "A picture of the page"], right: 1 },
      task: "Make a name called page: the reply from url, asked for with me as the headers, and read with json.load.",
      makes: ["page"],
      check: `try:
    ok = len(page["query"]["pages"][0]["extract"]) > 10000
except Exception:
    ok = False
if not ok:
    why = "page does not hold a whole article. It should be the read reply, not the reply itself."`,
      hints: ["Three things in a row: describe the request, send it, read what comes back. Each wraps the one before.", "Request takes the address and headers=. urlopen sends it. json.load reads it.", "Outline: page = json.____(urlopen(_______(___, headers=__)))"],
      manual: manual("Python manual: json.load", "library/json.html#json.load"),
      shown: "KSkpZW09c3JlZGFlaCAsbHJ1KHRzZXVxZVIobmVwb2xydShkYW9sLm5vc2ogPSBlZ2Fw",
    },
    {
      id: "get",
      title: "Make it a tool you can reuse",
      idea: "You will want twelve pages. Write the two steps once, inside your own named tool, and give it a title each time you use it. Finish with an empty line to run it.",
      predict: { q: "Running the lines that define a tool: what happens?", options: ["It fetches a page", "Nothing is fetched until you use the tool", "It fetches all twelve"], right: 1 },
      task: 'Define get(title). It asks for that page and gives back just its text, found at ["query"]["pages"][0]["extract"] in the reply.',
      makes: ["get"],
      check: `out = get("Radio")
if out is None:
    why = "get ran but gave nothing back."
elif not isinstance(out, str) or len(out) < 10000:
    why = "get should give back the article text and nothing else."
elif "Morse" not in get("Morse code"):
    why = "get should work for a title with a space in it, such as Morse code."
elif "Ada" not in get("Ada Lovelace"):
    why = "get should work for every title in titles, exactly as it is written there."
elif get("Abacus") == out:
    why = "get gives the same page whatever title you ask for."`,
      hints: ["It is your last two lines again, with the title swapped for whatever the tool was given, plus one line that hands the text back.", "def starts the tool; return hands a value back.", 'Outline: def get(_____): / url = ... quote(_____) / page = ... / return page["_____"]["_____"][_]["_______"]'],
      manual: manual("Python tutorial: defining functions", "tutorial/controlflow.html#defining-functions"),
      shown: "XSJ0Y2FydHhlIltdMFtdInNlZ2FwIltdInlyZXVxIltlZ2FwIG5ydXRlciAgICAKKSkpZW09c3JlZGFlaCAsbHJ1KHRzZXVxZVIobmVwb2xydShkYW9sLm5vc2ogPSBlZ2FwICAgIAopZWx0aXQoZXRvdXEgKyAiPXNlbHRpdCYiICsgaXBhID0gbHJ1ICAgIAo6KWVsdGl0KHRlZyBmZWQ=",
    },
    {
      id: "empty",
      title: "Somewhere to put them",
      idea: "A list holds things in order, and can grow one at a time.",
      predict: { q: "How long is a list with nothing in it?", options: ["0", "1", "It is an error to ask"], right: 0 },
      task: "Make a name called pages holding an empty list.",
      makes: ["pages"],
      check: `if pages != []:
    why = "pages should be a list with nothing in it yet."`,
      hints: ["A list is written with a pair of brackets.", "Square brackets, with nothing between them.", "Outline: pages = __"],
      manual: manual("Python tutorial: lists", "tutorial/introduction.html#lists"),
      shown: "XVsgPSBzZWdhcA==",
    },
    {
      id: "loop",
      title: "Fetch them all, politely",
      idea: "One request at a time with a pause. Twelve pages is tiny, but the habit is the point: at large scale, getting data lawfully and politely is most of the work.",
      predict: { q: "With a one second pause between pages, roughly how long will twelve pages take?", options: ["Under a second", "About twelve seconds or more", "Several minutes"], right: 1 },
      task: "For every title in titles, add that page's text to pages, then wait one second.",
      check: `if len(pages) != len(titles):
    why = f"pages holds {len(pages)} things; there are {len(titles)} titles."
elif not all(isinstance(p, str) and len(p) > 5000 for p in pages):
    why = "Something in pages is not a whole article."
elif len(frozenset(pages)) != len(titles):
    why = "The same page is in there more than once."
elif "sleep" not in attrs and "sleep" not in names:
    why = "The pages arrived, but with no pause between requests. Be polite: wait a second each time."`,
      hints: ["A loop runs the same indented lines once for each thing in a list.", "for ... in ...:, then the list's append, then time.sleep.", "Outline: for _ in ______: / pages.______(___(_)) / time._____(_)"],
      manual: manual("Python tutorial: for", "tutorial/controlflow.html#for-statements"),
      shown: "KTEocGVlbHMuZW1pdCAgICAKKSl0KHRlZyhkbmVwcGEuc2VnYXAgICAgCjpzZWx0aXQgbmkgdCByb2Y=",
    },
    {
      id: "raw",
      title: "One long piece of text",
      idea: "Twelve separate pages become one stream to learn from, with a line break between them.",
      predict: { q: "About how many characters are in twelve articles?", options: ["About 4,000", "About 40,000", "Hundreds of thousands"], right: 2 },
      task: "Make a name called raw: all of pages joined, with a new line between one page and the next.",
      makes: ["raw"],
      check: `if not isinstance(raw, str):
    why = "raw should be one piece of text, not a list."
elif not all(p in raw for p in pages):
    why = "Some of the pages did not make it into raw."
elif len(raw) != sum(len(p) for p in pages) + len(pages) - 1:
    why = "raw is not the pages with exactly one character between each pair."
elif raw[len(pages[0])] != chr(10):
    why = "The character between the pages is not a new line."`,
      hints: ["Text has a tool that glues a list together, putting itself between the pieces.", 'It is called join. A new line is written \\n inside quotes.', 'Outline: raw = "__".____(_____)'],
      manual: manual("Python manual: str.join", "library/stdtypes.html#str.join"),
      shown: "KXNlZ2FwKG5pb2ouIm5cIiA9IHdhcg==",
    },
    {
      id: "allowed",
      title: "Decide what may be seen",
      idea: "Every different character costs the model dials. Rare symbols appear a handful of times each and teach nothing, so you decide what it is allowed to see.",
      predict: { q: "If the text is lowercased first, do capital letters need to be allowed?", options: ["Yes", "No"], right: 1 },
      task: 'Make a name called allowed: the characters you keep. Take the small letters, digits, the space, the new line and some punctuation. Write them in one piece of text and put it through set(). Keep 60 characters or fewer.',
      makes: ["allowed"],
      check: `have = frozenset(allowed)
missing = [c for c in "abcdefghijklmnopqrstuvwxyz 0123456789." if c not in have]
if chr(10) not in have:
    why = "The new line is missing."
elif missing:
    why = "Missing from allowed: " + " ".join(repr(c) for c in missing[:8])
elif any(c.isupper() for c in have):
    why = "Capitals are in there. The text will be lowercased, so they are never needed."
elif not all(isinstance(c, str) and len(c) == 1 for c in have):
    why = "allowed should hold single characters."
elif len(have) > 60:
    why = f"That keeps {len(have)} different characters. Aim for 60 or fewer."`,
      hints: ["One long string with every character you want, each written once.", "Inside quotes, \\n is the new line. set() breaks text into its characters.", 'Outline: allowed = set("abc...z 012...9 __ .,")'],
      manual: manual("Python tutorial: sets", "tutorial/datastructures.html#sets"),
      shown: "KSIpKDs6PyEtJywublwgOTg3NjU0MzIxMHp5eHd2dXRzcnFwb25tbGtqaWhnZmVkY2JhIih0ZXMgPSBkZXdvbGxh",
    },
    {
      id: "clean",
      title: "Clean it",
      idea: "Lowercase everything, then let through only what you allowed. What comes out is all your model will ever know.",
      predict: { q: "Will the cleaned text be longer or shorter than raw?", options: ["Longer", "A little shorter", "Less than half as long"], right: 1 },
      task: "Make a name called text: every character of raw, lowercased, that is in allowed, joined back into one piece of text.",
      makes: ["text"],
      check: `low = raw.lower()
if not isinstance(text, str):
    why = "text should be one piece of text."
elif frozenset(text) - frozenset(allowed):
    why = "Characters you did not allow are still in text."
elif len(text) != sum(low.count(c) for c in frozenset(allowed)):
    why = f"text is {len(text):,} characters. The allowed characters of lowercased raw come to a different number."
elif text[:40] != low.translate({ord(c): None for c in frozenset(low) - frozenset(allowed)})[:40]:
    why = "The right characters, but not in their original order."`,
      hints: ["Walk along the lowercased text, keep a character only if it passes a test, and glue what is left.", '"".join(...) around a for ... in ... if ... inside.', 'Outline: text = "".____(c for c in raw._____() if c __ _______)'],
      manual: manual("Python tutorial: comprehensions", "tutorial/datastructures.html#list-comprehensions"),
      shown: "KWRld29sbGEgbmkgYyBmaSApKHJld29sLndhciBuaSBjIHJvZiBjKG5pb2ouIiIgPSB0eGV0",
    },
    {
      id: "dirty",
      kind: "break",
      title: "Break it: skip the cleaning",
      idea: "See what the model would have had to learn without your cleaning. Nothing here is kept.",
      predict: { q: "How many different characters are in the uncleaned text?", options: ["About 45", "About 70", "Well over 100"], right: 2 },
      task: "Count the different characters in raw.",
      check: `if "raw" not in names:
    why = "Count the uncleaned text, raw."
elif value != len(frozenset(raw)):
    why = f"Your line is worth {value!r}, which is not the number of different characters in raw."`,
      hints: ["First reduce raw to one of each character, then measure that.", "set() keeps one of each; len() measures.", "Outline: ___(___(raw))"],
      shown: "KSl3YXIodGVzKG5lbA==",
      after: "Most of those extra characters appear only a few times each. The model would pay dials for every one and learn almost nothing from them.",
    },
  ],
  done: "You have a few hundred thousand characters of clean text, fetched the allowed way.",
};

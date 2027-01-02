import { TYPE_STAGES } from "@/content/type";

// mymodel.py: the course's opening lines plus every accepted line, in order.
// It is ordinary Python; it needs only Python 3 and numpy.
export function program(lines: Record<string, string>): string {
  const parts = [
    `# mymodel.py
# Typed line by line at https://llm.bluegreyboxes.com/type
# Run it with:  python mymodel.py   (needs numpy: pip install numpy)
#
# The text it fetches is from English Wikipedia, licence CC BY-SA 4.0:
# https://creativecommons.org/licenses/by-sa/4.0/
# Articles are named in "titles" below; each is at https://en.wikipedia.org/wiki/<title>
# The text is modified here (lowercased, characters removed).`,
  ];
  for (const stage of TYPE_STAGES) {
    const typed = stage.steps.filter((s) => s.kind !== "break" && lines[s.id]).map((s) => lines[s.id]);
    if (!typed.length) continue;
    parts.push(`# --- Stage ${stage.n}: ${stage.title} ---`);
    if (stage.given) parts.push(`# Given by the course:\n${stage.given}`, "# Typed by you:");
    parts.push(typed.join("\n"));
  }
  parts.push(`# Added by the course: list what is in memory after the run.
for _name, _value in list(globals().items()):
    if not _name.startswith("_"):
        print(_name, type(_value).__name__, len(_value) if hasattr(_value, "__len__") else "")`);
  return parts.join("\n\n") + "\n";
}

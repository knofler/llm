import type { Config } from "./model";

// 76 short words: enough for patterns, small enough to train in a second.
export const WORDS =
  "cat car cot cap can cup cub cab dog dot dig den dad pig pin pit pan pen pet hen hat hot hut hop hip mat map mop mug man men net nut nap sun sit sat sad set bat bag bug bed big bun bus fan fin fit fox fun fog jam jet jog kit log leg lid lip lot mud red rat rug rip run tap ten tin top tub van vet web wet wig zip zap yes yak hug gum gap".split(
    " ",
  );

const FIVE = ["cat", "car", "cot", "dog", "dot"];

export type Variant = { id: string; label: string; cfg: Partial<Config> };

export type Lesson = {
  title: string;
  base: Config;
  variants: Variant[];
  /** The learner may edit the word list. */
  editWords?: boolean;
  /** Show the temperature slider. */
  temperature?: boolean;
  /** What the side panel shows: the learned table, or words the model writes. */
  peek: "table" | "writes";
  doThis: string;
  see: string;
  means: string[];
};

export const cfgOf = (c: Partial<Config>): Config => ({
  words: WORDS,
  kind: "table",
  context: 1,
  dims: 8,
  hidden: 32,
  lr: 2,
  batch: 0,
  steps: 120,
  holdout: 0,
  seed: 1,
  ...c,
});

export const LESSONS: Lesson[] = [
  {
    title: "Train on one word",
    base: cfgOf({ words: ["cat"], steps: 120 }),
    variants: [{ id: "go", label: "Train", cfg: {} }],
    editWords: true,
    peek: "table",
    doThis: "Press Train and watch the orange line. Then type a different single word and train again.",
    see: "The line starts on the dotted line near 1.4 and slides down almost to 0.",
    means: [
      "The vocabulary is every symbol the model can output: the letters in your text, plus “.” for “the word starts or ends here”. For “cat” that is 4 symbols.",
      "Before any training the model guesses evenly, 1 in 4 for each symbol. The loss for that is ln 4 ≈ 1.39, which is the dotted line. A blank model always starts at ln(vocabulary size).",
      "Loss = the average of −ln(the share the model gave the right next letter). 100% on the right letter scores 0; 1% scores 4.6. Lower is better.",
      "In “cat” every letter has exactly one letter after it, so the model can become completely sure and the loss reaches 0. The grid on the right is the whole model: row = this letter, column = the next letter, brighter = bigger share.",
    ],
  },
  {
    title: "Add a few words",
    base: cfgOf({ words: ["cat", "car", "cot"], steps: 120 }),
    variants: [{ id: "go", label: "Train", cfg: {} }],
    editWords: true,
    peek: "table",
    doThis: "Train once. Then add a word that starts the same way, such as “cap”, and train again.",
    see: "This time the line flattens out on the dashed line, above 0. The grey line is your last run, kept so you can compare.",
    means: [
      "After “c” the next letter is sometimes “a” and sometimes “o”. A model that only sees the last letter can’t know which, so the best it can do is split its bet, for example 67% “a” and 33% “o”.",
      "That unavoidable loss is the floor (dashed line). No amount of training gets under it. Only seeing more of the text can lower it, and step 5 does exactly that.",
      "Adding a word that shares letters adds more uncertainty, so the floor goes up. This is why loss on real text never reaches 0: language is genuinely uncertain.",
    ],
  },
  {
    title: "Change the step size",
    base: cfgOf({ words: FIVE, steps: 150 }),
    variants: [
      { id: "tiny", label: "Tiny steps (0.05)", cfg: { lr: 0.05 } },
      { id: "good", label: "Good steps (5)", cfg: { lr: 5 } },
      { id: "huge", label: "Huge steps (100)", cfg: { lr: 100 } },
    ],
    peek: "table",
    doThis: "Press all three buttons, one after another. Each run stays on the chart in grey.",
    see: "Tiny steps crawl down slowly. Good steps drop fast and settle on the floor. Huge steps jump around and never settle.",
    means: [
      "Every training step does three things: score the text (loss), work out for every number in the model which direction would lower the loss (the gradient, found by backprop), and move every number a little in that direction (gradient descent).",
      "How far each number moves is the learning rate. Too small and learning takes forever. Too big and each step overshoots the bottom of the valley, so the loss bounces or blows up.",
      "On a real training chart, a loss that stays flat and high usually means the learning rate is too small; sudden spikes usually mean it is too big.",
    ],
  },
  {
    title: "Learn from a handful at a time",
    base: cfgOf({ steps: 400, lr: 3 }),
    variants: [
      { id: "all", label: "All examples per step", cfg: { batch: 0 } },
      { id: "b16", label: "16 per step", cfg: { batch: 16 } },
      { id: "b2", label: "2 per step", cfg: { batch: 2 } },
    ],
    peek: "table",
    doThis: "Now the model reads 76 words. Try all three batch sizes.",
    see: "Using every example gives a smooth line. Using 16 gives a wiggly thin line. Using 2 is very jumpy. The bold line is a smoothed average of the thin one.",
    means: [
      "Real models learn from billions of examples, far too many to score at every step. So each step scores a random handful, called a batch, and moves the numbers based on that.",
      "A small batch makes each step cheap but noisy: a lucky handful can even score below the floor, and an unlucky one far above it. Over many steps the noise averages out.",
      "This is why real training graphs look hairy, and why tools like TensorBoard have a smoothing slider. Read the smoothed line for the trend, and the raw line for how noisy each batch is.",
    ],
  },
  {
    title: "Let it look further back",
    base: cfgOf({ steps: 1500, batch: 32, lr: 1 }),
    variants: [
      { id: "table", label: "Table: 1 letter back", cfg: { kind: "table", lr: 5 } },
      { id: "k2", label: "Network: 2 letters back", cfg: { kind: "net", context: 2, hidden: 32 } },
      { id: "k3", label: "Network: 3 letters back", cfg: { kind: "net", context: 3, hidden: 64 } },
    ],
    peek: "writes",
    doThis: "Run the table first, then the two networks. Watch the dashed floor and the parameter count.",
    see: "The networks’ floor sits lower than the table’s, and their line gets lower too. The parameter count grows from hundreds to thousands.",
    means: [
      "The table only ever sees the last letter. The network turns each letter into a short list of numbers (an embedding), joins the last few, mixes them in a hidden layer, and scores every possible next letter. That stack of layers is an MLP.",
      "Seeing two letters (“ca”) instead of one (“a”) removes a lot of uncertainty, so the floor drops. More numbers (parameters) let the model get closer to that new floor.",
      "Real language models make the same move at a vastly bigger scale: attention lets a transformer look back thousands of tokens, and it has billions of parameters instead of thousands.",
    ],
  },
  {
    title: "Check on words it never saw",
    base: cfgOf({ kind: "net", context: 3, hidden: 64, steps: 2000, batch: 8, lr: 0.5, holdout: 0.25 }),
    variants: [
      { id: "small", label: "Small network", cfg: { hidden: 16, dims: 4 } },
      { id: "big", label: "Big network", cfg: { hidden: 128 } },
    ],
    peek: "writes",
    doThis: "A quarter of the words are now hidden from training and only used for checking. Run both networks.",
    see: "Two lines now. Orange (training loss) keeps falling. Yellow (checking loss, on the hidden words) falls at first, then turns and climbs. The ring marks its lowest point.",
    means: [
      "Training loss only tells you how well the model knows the words it studied. The checking loss (usually called validation loss) tells you how well it handles new ones, which is what you actually want.",
      "When the yellow line turns upward while the orange keeps falling, the model has started memorising its training words instead of learning patterns that carry over. That is overfitting, and the widening gap measures it.",
      "Real teams save the model at the ring, the lowest validation loss, rather than at the end. The cures are more data, a smaller model, or stopping earlier.",
    ],
  },
  {
    title: "Make it write",
    base: cfgOf({ kind: "net", context: 3, hidden: 64, steps: 1500, batch: 32, lr: 1 }),
    variants: [{ id: "go", label: "Train", cfg: {} }],
    temperature: true,
    peek: "writes",
    doThis: "Press Train and watch the words on the right while the loss falls. Then move the temperature slider.",
    see: "At first it writes nonsense. As the loss falls the words start to look real. Low temperature repeats the same safe word; high temperature gets creative and misspells.",
    means: [
      "Writing is just prediction on repeat: get the shares for the next letter, draw one at random in proportion to its share (sampling), add it, and predict again until it draws “.”.",
      "Temperature divides the scores before they become shares. Below 1 it sharpens them, so the top letter nearly always wins. Above 1 it flattens them, so unlikely letters get picked too.",
      "Notice that the slider changes the writing without retraining anything. Temperature is a knob for using the model (inference), not for training it.",
    ],
  },
];

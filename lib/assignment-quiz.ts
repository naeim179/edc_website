export type AssignmentQuiz = {
  closed: boolean;
  reveal_mode: "after_submit" | "after_close";
  questions: { prompt: string; options: string[]; correct?: number }[];
};

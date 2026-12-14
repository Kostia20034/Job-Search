import fs from "node:fs";

import {
  resolveProfileAnswer
} from "./profileAnswers.js";

import type { Question } from "./extractQuestions.js";

const profile = JSON.parse(
  fs.readFileSync("profile.json", "utf8")
);

console.log("Work authorization profile:");
console.log(profile.workAuthorization);

const labels = [
  "Are you legally authorized to work in the United States?*",

  "Do you currently require immigration sponsorship for work authorization?*",

  "Will you require immigration sponsorship within the next 3-7 years for work authorization? (for example: F1, H1B, H4)*",

  "Will you now or at any point in the future require employer visa sponsorship (e.g., H-1B, TN, O-1)?*",

  "Will you now or in the future require sponsorship to work in the U.S.?*",

  "Do you now or will you in the future require visa sponsorship to work in the United States?*"
];

for (const [index, label] of labels.entries()) {

  const question: Question = {
    id: `test_${index}`,
    label,
    type: "combobox",
    options: ["Yes", "No"],
    required: true
  };

  const answer = resolveProfileAnswer(
    question,
    profile
  );

  console.log("\nQuestion:", label);
  console.log("Result:", answer?.value ?? "NOT MATCHED");
}
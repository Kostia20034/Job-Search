import "dotenv/config";
import Groq from "groq-sdk";

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});

export interface ResumeOptimization {
    assessment: {
        estimatedMatchScore: number;
        strengths: string[];
        weaknesses: string[];
        interviewConcerns: string[];
    };

    selectedBulletIds: string[];

    changedBullets: {
        id: string;
        text: string;
        reason: string;
    }[];

    highlightedSkills: string[];
    missingRequiredSkills: string[];
    missingPreferredSkills: string[];
    learningTopics: string[];
}

const SYSTEM_PROMPT = `
You are an experienced software engineering recruiter.

Compare the candidate's verified resume with the job requirements.

1. Estimate a match score from 0 to 100.
   This is a subjective estimate, not a real ATS score.

2. Explain 3-5 meaningful strengths using actual achievements.
   Identify important weaknesses and interview concerns.

3. Select 5-8 relevant existing bullet IDs.
   Keep the original resume order.
   Never invent IDs or experience.

4. Keep original bullet wording by default.
   Rewrite at most 2 bullets only if clearly beneficial.
   Never invent metrics, technologies, or achievements.
   Return changedBullets as [] if no changes are needed.

5. Identify matching skills and genuinely missing qualifications.
   Separate required from preferred skills.
   For alternatives like Python OR Go, knowing Python is enough.

6. Recommend at most 3 important learning topics.

Distinguish missing resume evidence from missing experience.
Judge the candidate fairly for the position's seniority.

Use only verified resume information.

Follow the provided JSON schema exactly.
`;

const stringArray = {
    type: "array",
    items: {
        type: "string"
    }
} as const;

export async function generateResumeTailoring(
    resume: unknown,
    job: unknown
): Promise<ResumeOptimization> {

    const response = await groq.chat.completions.create({
        model: "openai/gpt-oss-20b",
        temperature: 0,

        messages: [
            {
                role: "system",
                content: SYSTEM_PROMPT
            },
            {
                role: "user",
                content: JSON.stringify({ resume, job })
            }
        ],

        response_format: {
            type: "json_schema",
            json_schema: {
                name: "resume_tailoring",
                strict: true,

                schema: {
                    type: "object",

                    properties: {
                        assessment: {
                            type: "object",

                            properties: {
                                estimatedMatchScore: {
                                    type: "number"
                                },
                                strengths: stringArray,
                                weaknesses: stringArray,
                                interviewConcerns: stringArray
                            },

                            required: [
                                "estimatedMatchScore",
                                "strengths",
                                "weaknesses",
                                "interviewConcerns"
                            ],

                            additionalProperties: false
                        },

                        selectedBulletIds: stringArray,

                        changedBullets: {
                            type: "array",

                            items: {
                                type: "object",

                                properties: {
                                    id: {
                                        type: "string"
                                    },
                                    text: {
                                        type: "string"
                                    },
                                    reason: {
                                        type: "string"
                                    }
                                },

                                required: [
                                    "id",
                                    "text",
                                    "reason"
                                ],

                                additionalProperties: false
                            }
                        },

                        highlightedSkills: stringArray,
                        missingRequiredSkills: stringArray,
                        missingPreferredSkills: stringArray,
                        learningTopics: stringArray
                    },

                    required: [
                        "assessment",
                        "selectedBulletIds",
                        "changedBullets",
                        "highlightedSkills",
                        "missingRequiredSkills",
                        "missingPreferredSkills",
                        "learningTopics"
                    ],

                    additionalProperties: false
                }
            }
        }
    });

    const content = response.choices[0]?.message?.content;

    if (!content) {
        throw new Error("Empty Groq response");
    }

    return JSON.parse(content) as ResumeOptimization;
}


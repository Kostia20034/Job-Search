/*
 * Recognising technical skills
 *
 * In plain words: finds names like "Python" or "SQL" in a text. It is used to be sure that a cover
 * letter doesn't claim skills the user never listed.
 */

// Technical skills a text mentions, from a fixed list (no AI). Used to
// check that a cover letter names no skill the resume and job lack.

// The skill is named in the text ("Node.js", "C++", "PostgreSQL")
export function onResume(skill: string, resumeText: string): boolean {
  const name = skill.trim().toLowerCase();
  if (name.length < 1 || name.length > 40) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9+#])${escaped}(?![a-z0-9+#])`, "i").test(resumeText);
}

// The skills the app knows
const SKILLS = [
  "Java",
  "Python",
  "C++",
  "C#",
  "Golang",
  "Rust",
  "Kotlin",
  "Swift",
  "Scala",
  "Ruby",
  "PHP",
  "JavaScript",
  "TypeScript",
  "SQL",
  "Bash",
  "MATLAB",
  "React",
  "Angular",
  "Vue",
  "Next.js",
  "Node.js",
  "Express",
  "Spring Boot",
  "Django",
  "Flask",
  "FastAPI",
  ".NET",
  "GraphQL",
  "REST",
  "gRPC",
  "HTML",
  "CSS",
  "Tailwind CSS",
  "PostgreSQL",
  "MySQL",
  "SQLite",
  "MongoDB",
  "Redis",
  "Cassandra",
  "DynamoDB",
  "Elasticsearch",
  "Snowflake",
  "Kafka",
  "Spark",
  "Hadoop",
  "Airflow",
  "AWS",
  "Azure",
  "GCP",
  "Docker",
  "Kubernetes",
  "Terraform",
  "Linux",
  "CI/CD",
  "Jenkins",
  "GitHub Actions",
  "Git",
  "Playwright",
  "Selenium",
  "Cypress",
  "JUnit",
  "pytest",
  "Jest",
  "PyTorch",
  "TensorFlow",
  "Pandas",
  "NumPy",
  "LLM",
  "Machine Learning",
  "Microservices",
  "Distributed Systems",
  "Embedded",
  "RTOS",
  "Android",
  "iOS",
  "Hibernate",
  "RabbitMQ",
  "Firebase",
  "Prometheus",
  "Grafana",
  "Ansible",
  "Nginx",
  "Unity",
  "OpenCV",
  "Databricks"
];

// Names that are also plain words: matched case-sensitively. "C",
// "R", "Go" and "Spring" are left out: "D.C.", "Go beyond", "Spring
// 2027" would match.
const EXACT = new Set(["REST", "Swift", "Express", "Rust", "Embedded"]);

// All known skills a text mentions
export function skillsIn(description: string): string[] {
  if (!description) return [];
  return SKILLS.filter(skill =>
    EXACT.has(skill)
      ? new RegExp(
          `(?:^|[^A-Za-z0-9+#])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9+#])`
        ).test(description)
      : onResume(skill, description)
  );
}

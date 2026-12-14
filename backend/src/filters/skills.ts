import { onResume } from "./matchScore.js";

// Technical skills a job description mentions, from a fixed list (no
// AI). Used for the match score when the job has no AI analysis.

const SKILLS = [
  "Java", "Python", "C++", "C#", "Golang", "Rust", "Kotlin", "Swift", "Scala", "Ruby", "PHP",
  "JavaScript", "TypeScript", "SQL", "Bash", "MATLAB",
  "React", "Angular", "Vue", "Next.js", "Node.js", "Express", "Spring Boot", "Django", "Flask",
  "FastAPI", ".NET", "GraphQL", "REST", "gRPC", "HTML", "CSS", "Tailwind CSS",
  "PostgreSQL", "MySQL", "SQLite", "MongoDB", "Redis", "Cassandra", "DynamoDB", "Elasticsearch", "Snowflake",
  "Kafka", "Spark", "Hadoop", "Airflow",
  "AWS", "Azure", "GCP", "Docker", "Kubernetes", "Terraform", "Linux", "CI/CD", "Jenkins", "GitHub Actions", "Git",
  "Playwright", "Selenium", "Cypress", "JUnit", "pytest", "Jest",
  "PyTorch", "TensorFlow", "Pandas", "NumPy", "LLM", "Machine Learning",
  "Microservices", "Distributed Systems", "Embedded", "RTOS", "Android", "iOS",
  "Hibernate", "RabbitMQ", "Firebase", "Prometheus", "Grafana", "Ansible", "Nginx", "Unity", "OpenCV", "Databricks"
];

// Programming languages: used for the match score, but left out of
// "Technologies companies ask for" (Stats), which shows the rest
export const LANGUAGES = new Set([
  "Java", "Python", "C++", "C#", "Golang", "Rust", "Kotlin", "Swift", "Scala", "Ruby", "PHP",
  "JavaScript", "TypeScript", "SQL", "Bash", "MATLAB", "HTML", "CSS"
]);

// The group each technology is shown in
export const TECH_GROUPS: Record<string, string[]> = {
  "Frameworks and libraries": ["React", "Angular", "Vue", "Next.js", "Node.js", "Express", "Spring Boot", "Django", "Flask",
    "FastAPI", ".NET", "Hibernate", "Tailwind CSS", "GraphQL", "REST", "gRPC", "Android", "iOS", "Unity"],
  "Databases and messaging": ["PostgreSQL", "MySQL", "SQLite", "MongoDB", "Redis", "Cassandra", "DynamoDB", "Elasticsearch",
    "Snowflake", "Firebase", "Kafka", "RabbitMQ"],
  "Cloud and DevOps": ["AWS", "Azure", "GCP", "Docker", "Kubernetes", "Terraform", "Ansible", "Linux", "CI/CD", "Jenkins",
    "GitHub Actions", "Git", "Nginx", "Prometheus", "Grafana"],
  "Data and AI": ["Spark", "Hadoop", "Airflow", "Databricks", "PyTorch", "TensorFlow", "Pandas", "NumPy", "OpenCV", "LLM", "Machine Learning"],
  "Testing": ["Playwright", "Selenium", "Cypress", "JUnit", "pytest", "Jest"],
  "Systems": ["Microservices", "Distributed Systems", "Embedded", "RTOS"]
};

// Names that are also plain words: matched case-sensitively. "C",
// "R", "Go" and "Spring" are left out: "D.C.", "Go beyond", "Spring
// 2027" would match.
const EXACT = new Set(["REST", "Swift", "Express", "Rust", "Embedded"]);

export function skillsIn(description: string): string[] {
  if (!description) return [];
  return SKILLS.filter(skill => EXACT.has(skill)
    ? new RegExp(`(?:^|[^A-Za-z0-9+#])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9+#])`).test(description)
    : onResume(skill, description));
}

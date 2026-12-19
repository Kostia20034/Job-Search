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

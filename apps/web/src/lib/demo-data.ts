export const DEMO_CLASSES = [
  {
    id: "demo-tt-1",
    day: "Mon",
    time: "09:00 – 10:00",
    subject: "Data Structures & Algorithms",
    code: "CS301",
    teacher: "Prof. Ananya Rao",
    colorHex: "#1a73e8",
  },
  {
    id: "demo-tt-2",
    day: "Mon",
    time: "10:15 – 11:15",
    subject: "Operating Systems",
    code: "CS302",
    teacher: "Dr. Vikram Menon",
    colorHex: "#1e8e3e",
  },
  {
    id: "demo-tt-3",
    day: "Tue",
    time: "11:30 – 12:30",
    subject: "Database Management Systems",
    code: "CS303",
    teacher: "Prof. Meera Iyer",
    colorHex: "#f9ab00",
  },
  {
    id: "demo-tt-4",
    day: "Wed",
    time: "14:00 – 15:00",
    subject: "Computer Networks",
    code: "CS304",
    teacher: "Prof. Karthik Nair",
    colorHex: "#d93025",
  },
] as const;

export const DEMO_NOTES = [
  {
    id: "demo-note-1",
    title: "Module 2: Balanced Trees & Graph Traversal",
    subject: "Data Structures & Algorithms",
    category: "notes",
    summary: "AVL rotations, Red-Black invariants, BFS/DFS complexity cheat sheet.",
  },
  {
    id: "demo-note-2",
    title: "Unit 3: Deadlocks & CPU Scheduling",
    subject: "Operating Systems",
    category: "notes",
    summary: "Banker's algorithm worked examples and Round Robin Gantt charts.",
  },
  {
    id: "demo-note-3",
    title: "SQL Joins & B+ Tree Indexing Lab Sheet",
    subject: "Database Management Systems",
    category: "assignment",
    summary: "10 hands-on query optimization exercises for Semester 5.",
  },
] as const;

export const DEMO_EVENTS = [
  {
    id: "demo-ev-1",
    title: "Mid-Semester Practical Examination",
    type: "exam",
    startsAt: "2026-12-10T09:30:00Z",
    location: "CSE Lab Block B",
  },
  {
    id: "demo-ev-2",
    title: "DBMS Indexing Assignment Deadline",
    type: "assignment",
    startsAt: "2026-12-08T18:00:00Z",
    location: "Online Portal",
  },
  {
    id: "demo-ev-3",
    title: "SmartCampus Winter Hackathon",
    type: "hackathon",
    startsAt: "2026-12-14T10:00:00Z",
    location: "Main Auditorium",
  },
] as const;

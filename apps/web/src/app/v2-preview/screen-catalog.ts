export type Screen = {id:string;short:string;title:string;role:string;order:number;purpose:string;view:string;status:"live"|"partial"|"design";heading:string;fields:string[];columns:string[];action:string};
export const screens:Screen[]=[
  {
    "id": "01",
    "short": "Sign-in & roles",
    "title": "Sign-in and role selection",
    "role": "X",
    "order": 0,
    "purpose": "Role-specific login; student and employer registration entry; English except optional parent Tamil/English.",
    "view": "auth",
    "status": "live",
    "heading": "Choose your role",
    "fields": [
      "Email",
      "Password"
    ],
    "columns": [
      "Role",
      "Access"
    ],
    "action": "Sign in"
  },
  {
    "id": "50",
    "short": "Student registration",
    "title": "Student self-registration",
    "role": "X",
    "order": 1,
    "purpose": "Create independent account; email/phone verification; choose college, department, year, register number and program; submit affiliation evidence.",
    "view": "register",
    "status": "partial",
    "heading": "Student details",
    "fields": [
      "Name",
      "Email",
      "College",
      "Department",
      "Year",
      "Register number",
      "Program"
    ],
    "columns": [
      "Verification",
      "Allocation"
    ],
    "action": "Submit registration"
  },
  {
    "id": "51",
    "short": "Employer registration",
    "title": "Employer registration",
    "role": "X",
    "order": 2,
    "purpose": "Company identity, recruiter work email, verification evidence and terms; no talent access until approved.",
    "view": "employer-register",
    "status": "partial",
    "heading": "Company details",
    "fields": [
      "Company",
      "Representative",
      "Work email",
      "Evidence"
    ],
    "columns": [
      "Verification",
      "Access"
    ],
    "action": "Register company"
  },
  {
    "id": "44",
    "short": "Notifications",
    "title": "Notification centre",
    "role": "X",
    "order": 3,
    "purpose": "Role-scoped messages, delivery preferences and status; sensitive details stay inside portal.",
    "view": "notifications",
    "status": "design",
    "heading": "Notification centre",
    "fields": [
      "Type",
      "Status"
    ],
    "columns": [
      "Notification",
      "Date",
      "Status"
    ],
    "action": "Mark as read"
  },
  {
    "id": "12",
    "short": "Dashboard",
    "title": "Student dashboard",
    "role": "S",
    "order": 0,
    "purpose": "Own readiness, current batch, trainer, weekly learning and recruitment status.",
    "view": "dashboard",
    "status": "live",
    "heading": "Learning overview",
    "fields": [
      "Current batch"
    ],
    "columns": [
      "Course",
      "Progress",
      "Next activity"
    ],
    "action": "Continue learning"
  },
  {
    "id": "52",
    "short": "Onboarding status",
    "title": "Onboarding and batch status",
    "role": "S",
    "order": 1,
    "purpose": "Track affiliation review, program enrollment, waitlist and assigned batch; training unlocks only after eligible allocation.",
    "view": "onboarding",
    "status": "partial",
    "heading": "Affiliation and allocation",
    "fields": [
      "College",
      "Program"
    ],
    "columns": [
      "Application",
      "Status",
      "Assigned batch"
    ],
    "action": "View status"
  },
  {
    "id": "11",
    "short": "My courses",
    "title": "My courses",
    "role": "S",
    "order": 2,
    "purpose": "Courses published by assigned trainer to authorized batch; lessons, notes and progress.",
    "view": "courses",
    "status": "live",
    "heading": "Published courses",
    "fields": [
      "Course search"
    ],
    "columns": [
      "Course",
      "Lessons",
      "Progress"
    ],
    "action": "Continue course"
  },
  {
    "id": "08",
    "short": "Live sessions",
    "title": "Live sessions",
    "role": "S",
    "order": 3,
    "purpose": "Join assigned live classes, view recordings and attendance.",
    "view": "live",
    "status": "partial",
    "heading": "Upcoming classes",
    "fields": [
      "Session date"
    ],
    "columns": [
      "Class",
      "Time",
      "Attendance"
    ],
    "action": "Join class"
  },
  {
    "id": "24",
    "short": "Coding Lab",
    "title": "Coding Lab",
    "role": "S",
    "order": 4,
    "purpose": "Trainer-published coding problems, isolated code execution, test results and hints.",
    "view": "coding",
    "status": "partial",
    "heading": "Problem and solution",
    "fields": [
      "Language",
      "Source code"
    ],
    "columns": [
      "Test",
      "Verdict",
      "Runtime"
    ],
    "action": "Submit solution"
  },
  {
    "id": "23",
    "short": "Practice tests",
    "title": "Practice tests",
    "role": "S",
    "order": 5,
    "purpose": "Trainer-published timed tests, submissions, score and topic analysis.",
    "view": "assessments",
    "status": "partial",
    "heading": "Timed assessment",
    "fields": [
      "Question",
      "Answer options"
    ],
    "columns": [
      "Question",
      "Answered",
      "Marks"
    ],
    "action": "Submit test"
  },
  {
    "id": "29",
    "short": "Virtual labs",
    "title": "Virtual labs",
    "role": "S",
    "order": 6,
    "purpose": "Launch authorized Linux, Docker, notebook and AI/GPU environments; enforce quotas and lab access.",
    "view": "labs",
    "status": "partial",
    "heading": "Virtual lab workspace",
    "fields": [
      "Resource type",
      "Duration"
    ],
    "columns": [
      "Lab",
      "Quota",
      "Session status"
    ],
    "action": "Launch lab"
  },
  {
    "id": "30",
    "short": "Sprint board",
    "title": "Sprint board",
    "role": "S",
    "order": 7,
    "purpose": "Team projects, tasks, submissions and review status within batch.",
    "view": "projects",
    "status": "design",
    "heading": "Project sprint board",
    "fields": [
      "Project",
      "Milestone"
    ],
    "columns": [
      "To do",
      "In progress",
      "Review",
      "Done"
    ],
    "action": "Submit task"
  },
  {
    "id": "32",
    "short": "Portfolio & resume",
    "title": "Portfolio and resume",
    "role": "S",
    "order": 8,
    "purpose": "Student-controlled project evidence and resume; employer disclosure subject to consent and eligibility.",
    "view": "portfolio",
    "status": "design",
    "heading": "Resume and project evidence",
    "fields": [
      "Headline",
      "Skills",
      "Project link"
    ],
    "columns": [
      "Project",
      "Artifact",
      "Visibility"
    ],
    "action": "Save portfolio"
  },
  {
    "id": "26",
    "short": "Certificates",
    "title": "Certificates",
    "role": "S",
    "order": 9,
    "purpose": "Earned certificates and external proof verification.",
    "view": "certificates",
    "status": "design",
    "heading": "Certificate library",
    "fields": [
      "Certificate name",
      "Issuer",
      "Proof reference"
    ],
    "columns": [
      "Certificate",
      "Issuer",
      "Verification"
    ],
    "action": "Submit proof"
  },
  {
    "id": "36",
    "short": "Mock interviews",
    "title": "Mock interviews",
    "role": "S",
    "order": 10,
    "purpose": "Book trainer slots and receive feedback, rubric and score.",
    "view": "interviews",
    "status": "design",
    "heading": "Mock interview booking",
    "fields": [
      "Topic",
      "Available slot"
    ],
    "columns": [
      "Interview",
      "Schedule",
      "Feedback"
    ],
    "action": "Book slot"
  },
  {
    "id": "34",
    "short": "Discussions",
    "title": "Discussions",
    "role": "S",
    "order": 11,
    "purpose": "Trainer-moderated batch groups, doubts and learning messages; no college training chat.",
    "view": "discussions",
    "status": "design",
    "heading": "Batch discussions",
    "fields": [
      "Group",
      "Message"
    ],
    "columns": [
      "Thread",
      "Author",
      "Updated"
    ],
    "action": "Send message"
  },
  {
    "id": "25",
    "short": "AI Study Buddy",
    "title": "AI Study Buddy",
    "role": "S",
    "order": 12,
    "purpose": "Course-limited tutor and usage cap; not a standalone readiness score input.",
    "view": "buddy",
    "status": "design",
    "heading": "AI learning assistant",
    "fields": [
      "Course",
      "Question"
    ],
    "columns": [
      "Conversation",
      "Topic",
      "Usage"
    ],
    "action": "Ask tutor"
  },
  {
    "id": "53",
    "short": "Readiness details",
    "title": "Readiness details",
    "role": "S",
    "order": 13,
    "purpose": "Own score, evidence breakdown, freshness and improvement actions; incomplete evidence marked separately.",
    "view": "readiness",
    "status": "partial",
    "heading": "Readiness breakdown",
    "fields": [
      "Evidence category"
    ],
    "columns": [
      "Component",
      "Weight",
      "Evidence",
      "Score"
    ],
    "action": "View evidence"
  },
  {
    "id": "54",
    "short": "Recruitment consent",
    "title": "Recruitment visibility and consent",
    "role": "S",
    "order": 14,
    "purpose": "Opt in or withdraw talent visibility; preview eligible shared fields; separate consent for contact release.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Recruitment privacy",
    "fields": [
      "Skills",
      "Sharing consent"
    ],
    "columns": [
      "Shared field",
      "Visibility"
    ],
    "action": "Save consent"
  },
  {
    "id": "55",
    "short": "My opportunities",
    "title": "My opportunities",
    "role": "S",
    "order": 15,
    "purpose": "Receive college-forwarded requests; accept or decline, view interview schedule and outcomes.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Forwarded opportunities",
    "fields": [
      "Request status"
    ],
    "columns": [
      "Company",
      "Role",
      "Status"
    ],
    "action": "Respond to opportunity"
  },
  {
    "id": "13",
    "short": "Dashboard",
    "title": "Trainer dashboard",
    "role": "T",
    "order": 0,
    "purpose": "Assigned batches, readiness and at-risk students, upcoming classes and grading workload.",
    "view": "trainer-dashboard",
    "status": "partial",
    "heading": "Training overview",
    "fields": [
      "Assigned batch"
    ],
    "columns": [
      "Batch",
      "Students",
      "Upcoming work"
    ],
    "action": "View batch"
  },
  {
    "id": "04",
    "short": "Assigned batches",
    "title": "Assigned batches and roster",
    "role": "T",
    "order": 1,
    "purpose": "View IREP-assigned cross-college batches and enrolled learners; no college-controlled allocation.",
    "view": "roster",
    "status": "live",
    "heading": "Assigned student roster",
    "fields": [
      "Batch"
    ],
    "columns": [
      "Student",
      "Program",
      "Status"
    ],
    "action": "View roster"
  },
  {
    "id": "56",
    "short": "Course authoring",
    "title": "Course authoring",
    "role": "T",
    "order": 2,
    "purpose": "Create courses, modules, lessons, materials; draft and publish to assigned batch only.",
    "view": "courses",
    "status": "live",
    "heading": "Course builder",
    "fields": [
      "Batch",
      "Course title",
      "Module",
      "Lesson"
    ],
    "columns": [
      "Course",
      "Publication",
      "Lessons"
    ],
    "action": "Publish course"
  },
  {
    "id": "22",
    "short": "Assessments & coding",
    "title": "Assessments and coding authoring",
    "role": "T",
    "order": 3,
    "purpose": "Create coding problems, test cases, aptitude and practice tests, then publish to authorized batches.",
    "view": "assessment-author",
    "status": "partial",
    "heading": "Assessment builder",
    "fields": [
      "Batch",
      "Title",
      "Question",
      "Marks"
    ],
    "columns": [
      "Assessment",
      "Type",
      "Status"
    ],
    "action": "Publish assessment"
  },
  {
    "id": "07",
    "short": "Live classroom",
    "title": "Live classroom",
    "role": "T",
    "order": 4,
    "purpose": "Trainer hosts assigned batch sessions with attendance events and recording links.",
    "view": "live",
    "status": "partial",
    "heading": "Classroom controls",
    "fields": [
      "Assigned session"
    ],
    "columns": [
      "Student",
      "Join activity",
      "Attendance"
    ],
    "action": "Start class"
  },
  {
    "id": "05",
    "short": "Schedule",
    "title": "Schedule",
    "role": "T",
    "order": 5,
    "purpose": "Schedule and reschedule classes for assigned batches without college approval; handle conflicts.",
    "view": "live",
    "status": "partial",
    "heading": "Class scheduling",
    "fields": [
      "Batch",
      "Topic",
      "Start time",
      "Duration"
    ],
    "columns": [
      "Class",
      "Date",
      "Status"
    ],
    "action": "Schedule class"
  },
  {
    "id": "09",
    "short": "Attendance",
    "title": "Attendance",
    "role": "T",
    "order": 6,
    "purpose": "Review automated attendance, approved corrections and auditable overrides.",
    "view": "live",
    "status": "partial",
    "heading": "Attendance review",
    "fields": [
      "Session",
      "Student",
      "Reason"
    ],
    "columns": [
      "Student",
      "Attendance",
      "Marked at"
    ],
    "action": "Save attendance"
  },
  {
    "id": "57",
    "short": "Projects & labs",
    "title": "Project and lab authoring",
    "role": "T",
    "order": 7,
    "purpose": "Create project milestones, lab assignments and rubrics; assign to authorized batches.",
    "view": "labs",
    "status": "partial",
    "heading": "Project and lab authoring",
    "fields": [
      "Batch",
      "Title",
      "Resource",
      "Instructions"
    ],
    "columns": [
      "Assignment",
      "Type",
      "Status"
    ],
    "action": "Publish assignment"
  },
  {
    "id": "31",
    "short": "Code & project reviews",
    "title": "Code and project reviews",
    "role": "T",
    "order": 8,
    "purpose": "Review submissions and pull requests, rubric scores and change requests.",
    "view": "coding",
    "status": "partial",
    "heading": "Submission review",
    "fields": [
      "Problem",
      "Student"
    ],
    "columns": [
      "Submission",
      "Verdict",
      "Feedback"
    ],
    "action": "Review submission"
  },
  {
    "id": "37",
    "short": "Mock interviews",
    "title": "Mock interview management",
    "role": "T",
    "order": 9,
    "purpose": "Create slots, assess performance and release feedback.",
    "view": "trainer-interviews",
    "status": "design",
    "heading": "Interview management",
    "fields": [
      "Batch",
      "Topic",
      "Slot",
      "Rubric"
    ],
    "columns": [
      "Student",
      "Interview",
      "Feedback"
    ],
    "action": "Create slot"
  },
  {
    "id": "43",
    "short": "Approvals",
    "title": "Approvals",
    "role": "T",
    "order": 10,
    "purpose": "Review external certificates, restricted lab access and optional parent leave requests.",
    "view": "approvals",
    "status": "design",
    "heading": "Approval queue",
    "fields": [
      "Request type",
      "Status"
    ],
    "columns": [
      "Student",
      "Request",
      "Decision"
    ],
    "action": "Review request"
  },
  {
    "id": "35",
    "short": "Learning messages",
    "title": "Learning message hub",
    "role": "T",
    "order": 11,
    "purpose": "Batch group announcements, student doubts and permitted learning messages; no college inbox.",
    "view": "messages",
    "status": "design",
    "heading": "Learning message hub",
    "fields": [
      "Assigned batch",
      "Announcement"
    ],
    "columns": [
      "Group",
      "Messages",
      "Updated"
    ],
    "action": "Send announcement"
  },
  {
    "id": "14",
    "short": "At-risk students",
    "title": "At-risk students",
    "role": "T",
    "order": 12,
    "purpose": "Identify learning gaps and create interventions for assigned learners.",
    "view": "readiness",
    "status": "partial",
    "heading": "Learning support",
    "fields": [
      "Assigned batch"
    ],
    "columns": [
      "Student",
      "Evidence",
      "Support need"
    ],
    "action": "View evidence"
  },
  {
    "id": "21",
    "short": "Evaluation & reports",
    "title": "Evaluation and reports",
    "role": "T",
    "order": 13,
    "purpose": "Release assessment evidence, review readiness trends and approve optional parent progress reports.",
    "view": "readiness",
    "status": "partial",
    "heading": "Evaluation and reports",
    "fields": [
      "Batch"
    ],
    "columns": [
      "Student",
      "Assessment",
      "Readiness"
    ],
    "action": "Review report"
  },
  {
    "id": "19",
    "short": "Readiness overview",
    "title": "College readiness overview",
    "role": "C",
    "order": 0,
    "purpose": "Read-only readiness analytics for own verified affiliated students; no batch or trainer management.",
    "view": "college",
    "status": "partial",
    "heading": "College overview",
    "fields": [
      "Department"
    ],
    "columns": [
      "Students",
      "Allocated",
      "Evidence"
    ],
    "action": "View readiness"
  },
  {
    "id": "39",
    "short": "Readiness explorer",
    "title": "Placement readiness explorer",
    "role": "C",
    "order": 1,
    "purpose": "Filter own students by department, year and readiness; view permitted score summaries and evidence categories.",
    "view": "college",
    "status": "partial",
    "heading": "Student readiness explorer",
    "fields": [
      "Name",
      "Department",
      "Year"
    ],
    "columns": [
      "Student",
      "Program",
      "Readiness"
    ],
    "action": "View report"
  },
  {
    "id": "20",
    "short": "Readiness reports",
    "title": "Readiness reports",
    "role": "C",
    "order": 2,
    "purpose": "Read-only reports or authorized exports of own students' readiness; no private learning data.",
    "view": "college",
    "status": "partial",
    "heading": "Readiness report",
    "fields": [
      "Department",
      "Year"
    ],
    "columns": [
      "Student",
      "Readiness",
      "Evidence"
    ],
    "action": "Export report"
  },
  {
    "id": "58",
    "short": "Recruitment inbox",
    "title": "Recruitment inbox",
    "role": "C",
    "order": 3,
    "purpose": "Review verified employer requests for own affiliated students; approve forwarding or reject with reason.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Incoming requests",
    "fields": [
      "Status"
    ],
    "columns": [
      "Company",
      "Student",
      "Role",
      "Status"
    ],
    "action": "Review request"
  },
  {
    "id": "59",
    "short": "Recruitment coordination",
    "title": "Recruitment coordination",
    "role": "C",
    "order": 4,
    "purpose": "Forward approved requests to students, coordinate interviews, track student consent and outcomes; no training controls.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Recruitment coordination",
    "fields": [
      "Request status"
    ],
    "columns": [
      "Opportunity",
      "Student response",
      "Outcome"
    ],
    "action": "Forward opportunity"
  },
  {
    "id": "60",
    "short": "Dashboard",
    "title": "Employer dashboard",
    "role": "E",
    "order": 0,
    "purpose": "Verified recruiter overview of eligible talent, shortlists, requests and progress.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Employer overview",
    "fields": [
      "Company status"
    ],
    "columns": [
      "Candidate",
      "Request",
      "Status"
    ],
    "action": "Discover talent"
  },
  {
    "id": "61",
    "short": "Talent discovery",
    "title": "Talent discovery",
    "role": "E",
    "order": 1,
    "purpose": "Find consented, eligible students with current verified affiliation and permitted readiness data; search by skills and readiness.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Talent directory",
    "fields": [
      "Skills",
      "Program"
    ],
    "columns": [
      "Candidate",
      "College",
      "Skills"
    ],
    "action": "View profile"
  },
  {
    "id": "62",
    "short": "Candidate profile",
    "title": "Candidate readiness profile",
    "role": "E",
    "order": 2,
    "purpose": "View approved profile fields, readiness evidence summary and student-shared portfolio; no private contact details or notes.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Candidate readiness profile",
    "fields": [
      "Candidate"
    ],
    "columns": [
      "Shared field",
      "Value"
    ],
    "action": "Review candidate"
  },
  {
    "id": "63",
    "short": "Shortlist",
    "title": "Shortlist",
    "role": "E",
    "order": 3,
    "purpose": "Save eligible profiles and remove candidates; recheck consent and eligibility on every access.",
    "view": "shortlist",
    "status": "design",
    "heading": "Saved candidate references",
    "fields": [
      "Candidate reference"
    ],
    "columns": [
      "Candidate",
      "Consent status",
      "Action"
    ],
    "action": "Save candidate"
  },
  {
    "id": "64",
    "short": "Create request",
    "title": "Create recruitment request",
    "role": "E",
    "order": 4,
    "purpose": "Select shortlisted candidates, role, job details and interview intent; send to each candidate's college, never directly to student.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Recruitment request",
    "fields": [
      "Candidate",
      "Job title",
      "Opportunity details"
    ],
    "columns": [
      "College",
      "Request",
      "Status"
    ],
    "action": "Send request"
  },
  {
    "id": "65",
    "short": "Request tracking",
    "title": "Request tracking",
    "role": "E",
    "order": 5,
    "purpose": "Track review, forwarding, student decision, interview and outcome statuses; limited contact only if separately authorized by policy and consent.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Recruitment tracking",
    "fields": [
      "Status"
    ],
    "columns": [
      "Candidate",
      "Job title",
      "Status"
    ],
    "action": "View request"
  },
  {
    "id": "66",
    "short": "Company profile",
    "title": "Company profile and access",
    "role": "E",
    "order": 6,
    "purpose": "Manage company profile and authorized recruiter access; identity changes may require reverification.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Company profile",
    "fields": [
      "Company",
      "Representative"
    ],
    "columns": [
      "Verification",
      "Recruiter",
      "Access"
    ],
    "action": "Update company"
  },
  {
    "id": "45",
    "short": "College directory",
    "title": "Colleges and affiliation directory",
    "role": "A",
    "order": 0,
    "purpose": "Maintain verified college and department directory, provision college readiness/recruitment accounts; no training ownership by college.",
    "view": "admin-directory",
    "status": "partial",
    "heading": "College directory",
    "fields": [
      "College",
      "Department",
      "Code"
    ],
    "columns": [
      "College",
      "Department",
      "Status"
    ],
    "action": "Create college"
  },
  {
    "id": "67",
    "short": "Student verification",
    "title": "Student verification",
    "role": "A",
    "order": 1,
    "purpose": "Verify affiliation evidence and student eligibility; approve, reject or request correction; audit all decisions.",
    "view": "verification",
    "status": "live",
    "heading": "Affiliation review",
    "fields": [
      "Student",
      "Decision",
      "Reason"
    ],
    "columns": [
      "Student",
      "College",
      "Status"
    ],
    "action": "Review affiliation"
  },
  {
    "id": "68",
    "short": "Batch management",
    "title": "Batch management",
    "role": "A",
    "order": 2,
    "purpose": "Create program-based, potentially cross-college batches; capacity, schedule and enrollment rules independent of college.",
    "view": "batches",
    "status": "partial",
    "heading": "Batch management",
    "fields": [
      "Program",
      "Capacity"
    ],
    "columns": [
      "Batch",
      "Program",
      "Seats"
    ],
    "action": "Create batch"
  },
  {
    "id": "69",
    "short": "Student allocation",
    "title": "Student allocation and waitlist",
    "role": "A",
    "order": 3,
    "purpose": "Allocate verified eligible students to batches; capacity checks, waitlist, transfer and enrollment history.",
    "view": "allocation",
    "status": "partial",
    "heading": "Student allocation",
    "fields": [
      "Batch",
      "Student"
    ],
    "columns": [
      "Student",
      "Program",
      "Enrollment"
    ],
    "action": "Allocate student"
  },
  {
    "id": "70",
    "short": "Trainer allocation",
    "title": "Trainer management and allocation",
    "role": "A",
    "order": 4,
    "purpose": "Create/invite trainer accounts and assign trainers to batches; explicit batch authorization.",
    "view": "allocation",
    "status": "partial",
    "heading": "Trainer allocation",
    "fields": [
      "Trainer",
      "Batch"
    ],
    "columns": [
      "Trainer",
      "Batch",
      "Status"
    ],
    "action": "Assign trainer"
  },
  {
    "id": "71",
    "short": "Employer verification",
    "title": "Employer verification",
    "role": "A",
    "order": 5,
    "purpose": "Verify company/recruiter identity, approve or reject, suspend and revoke access with audit trail.",
    "view": "recruitment",
    "status": "partial",
    "heading": "Employer verification",
    "fields": [
      "Company",
      "Decision",
      "Reason"
    ],
    "columns": [
      "Company",
      "Evidence",
      "Status"
    ],
    "action": "Review company"
  },
  {
    "id": "46",
    "short": "Content governance",
    "title": "Platform content and governance",
    "role": "A",
    "order": 6,
    "purpose": "Optional reusable templates and standards; trainers independently author ordinary learning content.",
    "view": "governance",
    "status": "design",
    "heading": "Reusable content templates",
    "fields": [
      "Template name",
      "Category"
    ],
    "columns": [
      "Template",
      "Version",
      "Status"
    ],
    "action": "Create template"
  },
  {
    "id": "47",
    "short": "Usage & billing",
    "title": "Usage and billing",
    "role": "A",
    "order": 7,
    "purpose": "Meter AI, GPU/lab hours and storage against account/program quotas; configure limits and invoices.",
    "view": "usage",
    "status": "design",
    "heading": "Resource quota and billing",
    "fields": [
      "Program",
      "Resource",
      "Period"
    ],
    "columns": [
      "Resource",
      "Usage",
      "Allowance"
    ],
    "action": "Configure quota"
  },
  {
    "id": "48",
    "short": "Audit & consent",
    "title": "Audit and consent",
    "role": "A",
    "order": 8,
    "purpose": "Record affiliation, allocation, consent, recruitment state changes and sensitive actions; privacy requests and retention.",
    "view": "audit",
    "status": "design",
    "heading": "Audit and consent",
    "fields": [
      "Actor",
      "Action",
      "Date"
    ],
    "columns": [
      "Actor",
      "Action",
      "Scope",
      "Timestamp"
    ],
    "action": "Review audit"
  },
  {
    "id": "49",
    "short": "Support desk",
    "title": "Support desk",
    "role": "A",
    "order": 9,
    "purpose": "Role-scoped tickets, audited support access and replies.",
    "view": "support",
    "status": "design",
    "heading": "Support desk",
    "fields": [
      "Priority",
      "Status"
    ],
    "columns": [
      "Ticket",
      "Requester",
      "Status"
    ],
    "action": "Reply to ticket"
  },
  {
    "id": "72",
    "short": "Platform dashboard",
    "title": "Platform dashboard and monitoring",
    "role": "A",
    "order": 10,
    "purpose": "Platform-wide operations, enrollment, service health and aggregate recruitment metrics; no routine private message access.",
    "view": "admin-overview",
    "status": "partial",
    "heading": "Platform overview",
    "fields": [
      "Reporting period"
    ],
    "columns": [
      "Module",
      "Records",
      "Status"
    ],
    "action": "Refresh overview"
  },
  {
    "id": "15",
    "short": "Progress overview",
    "title": "Parent overview (optional)",
    "role": "P",
    "order": 0,
    "purpose": "Linked-student progress summary only after valid consent; no recruitment or training authority.",
    "view": "parent-summary",
    "status": "partial",
    "heading": "Linked student progress",
    "fields": [
      "Student"
    ],
    "columns": [
      "Component",
      "Evidence",
      "Score"
    ],
    "action": "View progress"
  },
  {
    "id": "16",
    "short": "Progress reports",
    "title": "Parent progress reports (optional)",
    "role": "P",
    "order": 1,
    "purpose": "Read-only approved monthly reports and PDFs.",
    "view": "parent-reports",
    "status": "partial",
    "heading": "Monthly progress reports",
    "fields": [
      "Student",
      "Month"
    ],
    "columns": [
      "Report",
      "Released on",
      "Status"
    ],
    "action": "Open report"
  },
  {
    "id": "10",
    "short": "Attendance",
    "title": "Parent attendance (optional)",
    "role": "P",
    "order": 2,
    "purpose": "Linked student attendance; leave request only if retained and approved by trainer.",
    "view": "parent-attendance",
    "status": "partial",
    "heading": "Attendance summary",
    "fields": [
      "Student",
      "Period"
    ],
    "columns": [
      "Session",
      "Attendance",
      "Status"
    ],
    "action": "View attendance"
  },
  {
    "id": "27",
    "short": "Certificates",
    "title": "Parent certificates (optional)",
    "role": "P",
    "order": 3,
    "purpose": "Read-only linked student earned/verified certificates.",
    "view": "parent-certificates",
    "status": "design",
    "heading": "Linked certificates",
    "fields": [
      "Student"
    ],
    "columns": [
      "Certificate",
      "Issuer",
      "Status"
    ],
    "action": "Open certificate"
  },
  {
    "id": "33",
    "short": "Projects & portfolio",
    "title": "Parent portfolio (optional)",
    "role": "P",
    "order": 4,
    "purpose": "View student-shared linked projects subject to permissions.",
    "view": "parent-portfolio",
    "status": "design",
    "heading": "Shared student projects",
    "fields": [
      "Student"
    ],
    "columns": [
      "Project",
      "Milestone",
      "Visibility"
    ],
    "action": "Open project"
  },
  {
    "id": "18",
    "short": "Message trainer",
    "title": "Parent–trainer messaging (optional)",
    "role": "P",
    "order": 5,
    "purpose": "If enabled, linked parent may contact assigned trainer about learning; no college or employer messaging.",
    "view": "parent-messages",
    "status": "design",
    "heading": "Learning messages",
    "fields": [
      "Student",
      "Trainer",
      "Message"
    ],
    "columns": [
      "Thread",
      "Date",
      "Status"
    ],
    "action": "Send message"
  }
];
export const roles:Record<string,string>={X:"Shared / platform",S:"Student",T:"Trainer",C:"College",E:"Employer",A:"IREP Admin",P:"Parent"};
export const roleCode:Record<string,string>={student:"S",trainer:"T",v2_college_viewer:"C",v2_employer:"E",irep_admin:"A",v2_parent_viewer:"P"};
export const home:Record<string,string>={S:"12",T:"13",C:"19",E:"60",A:"72",P:"15"};
export const findScreen=(id:string)=>screens.find(s=>s.id===id);

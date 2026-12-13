/** Student lab routes (plan S1–S7). Ids are encoded, since they come from the API. */
const enc = encodeURIComponent;

export const labRoutes = {
  home: "/student/labs",
  session: (id: string) => `/student/labs/sessions/${enc(id)}`,
  assessment: (id: string) => `/student/labs/assessments/${enc(id)}`,
  result: (id: string) => `/student/labs/assessments/${enc(id)}/result`,
};

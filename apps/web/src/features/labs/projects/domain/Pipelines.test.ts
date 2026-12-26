import { describe, expect, it } from "vitest";
import { readAct, readGitlab } from "./Pipelines";

// Recorded from gitlab-ci-local 4.79.1 in a DevOps machine.
const gitlab = `parsing and downloads finished in 114 ms.
check  starting shell (test)
broken starting shell (test)
broken $ exit 3
broken finished in 66 ms  WARN 3 
check  $ echo "tests passed $((6*7))"
check  > tests passed 42
check  finished in 77 ms
pack   starting alpine:3.22 (build)
pack   $ cat /etc/alpine-release > out.txt
pack   finished in 35 s
unit   starting shell (test)
unit   $ no-such-program
unit   > bash: no-such-program: command not found
unit   finished in 9 ms  FAIL 127 

 PASS  check 
 PASS  pack  
 WARN  broken  pre_script
 FAIL  unit
pipeline finished in 36 s`;

describe("reading a pipeline's output", () => {
  it("finds the jobs, stages, steps and results of GitLab CI", () => {
    const jobs = readGitlab(gitlab);
    expect(jobs.map((j) => [j.name, j.stage, j.result])).toEqual([["check", "test", "Succeeded"], ["broken", "test", "Failed, allowed"], ["pack", "build", "Succeeded"], ["unit", "test", "Failed"]]);
    expect(jobs[3].steps).toEqual([{ name: "no-such-program", result: "failure" }]);
    expect(jobs[0].log).toContain("> tests passed 42");
  });
  it("shows a job that is still working as running", () => {
    expect(readGitlab(gitlab.split("\n").slice(0, 7).join("\n"))[0].result).toBe("Running");
  });
  it("reads act, also when the last line has only half arrived", () => {
    const rows = [{ jobID: "test", job: "CI/test", stage: "Main", step: "Check", msg: "x" }, { jobID: "test", job: "CI/test", stage: "Main", step: "Check", stepResult: "failure", msg: "exit 3" }, { jobID: "test", job: "CI/test", jobResult: "failure", msg: "Job failed" }];
    expect(readAct(rows.map((r) => JSON.stringify(r)).join("\n") + '\n{"jobID":"te')).toEqual([{ name: "test", result: "Failed", steps: [{ name: "Check", result: "failure" }], log: ["x", "exit 3", "Job failed"] }]);
  });
});

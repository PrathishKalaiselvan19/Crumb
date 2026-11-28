import type { File, Reporter, Task } from "vitest";

/**
 * Prints a pass/fail summary of the five judging scenarios at the end of a run.
 * A test belongs to a scenario when its name starts with [Normal], [Missing data],
 * [Failure], [Duplicate] or [Outdated].
 */
const SCENARIOS = ["Normal", "Missing data", "Failure", "Duplicate", "Outdated"] as const;

export default class JudgingReporter implements Reporter {
  onFinished(files: File[] = []) {
    const tests: Task[] = [];
    const walk = (task: Task) => {
      if (task.type === "test") tests.push(task);
      if ("tasks" in task) task.tasks.forEach(walk);
    };
    files.forEach(walk);

    const lines: string[] = ["", "==================== CRUMB JUDGING TESTS ===================="];
    let allPassed = true;
    for (const scenario of SCENARIOS) {
      const own = tests.filter((t) => t.name.startsWith(`[${scenario}]`));
      const passed = own.filter((t) => t.result?.state === "pass").length;
      const failed = own.filter((t) => t.result?.state === "fail").length;
      const skipped = own.length - passed - failed;
      const status = failed > 0 ? "FAIL" : passed === 0 ? "SKIP" : "PASS";
      if (status !== "PASS") allPassed = false;
      lines.push(
        `  ${status.padEnd(4)}  ${scenario.padEnd(13)} ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}`,
      );
      for (const t of own.filter((x) => x.result?.state === "fail")) lines.push(`          x ${t.name}`);
    }
    const total = tests.length;
    const totalPassed = tests.filter((t) => t.result?.state === "pass").length;
    const totalFailed = tests.filter((t) => t.result?.state === "fail").length;
    lines.push("--------------------------------------------------------------");
    lines.push(`  All tests: ${totalPassed}/${total} passed, ${totalFailed} failed`);
    lines.push(`  Result: ${allPassed && totalFailed === 0 ? "ALL JUDGING SCENARIOS PASS" : "SOME SCENARIOS DID NOT PASS"}`);
    lines.push("==============================================================", "");
    console.log(lines.join("\n"));
  }
}

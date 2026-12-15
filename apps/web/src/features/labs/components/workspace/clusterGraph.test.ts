/** The Cluster tab's picture: what Kubernetes links, the graph links. */
import { describe, expect, it } from "vitest";
import { MockMachine } from "../../mocks/machine/machine";
import { clusterGraph } from "./ClusterTab";

describe("clusterGraph", () => {
  it("links Service → Pod by selector and Deployment → ReplicaSet → Pod by owner", () => {
    const m = new MockMachine("docker_k8s");
    m.run("docker build -t shop-app:1.0 shop-app", { cwd: "/home/priya" });
    const r = m.run("kubectl apply -f k8s/", { cwd: "/home/priya" });
    expect(r.code).toBe(0);
    m.cluster!.ageAll(60_000);
    const g = clusterGraph(m.cluster!.toApi());
    const kinds = g.nodes.map((n) => n.id.split("/")[0]);
    expect(kinds).toEqual(expect.arrayContaining(["Service", "Deployment", "ReplicaSet", "Pod"]));
    const edge = (from: string, to: string) => g.edges.some((e) => e.source.startsWith(from) && e.target.startsWith(to));
    expect(edge("Deployment/", "ReplicaSet/")).toBe(true);
    expect(edge("ReplicaSet/", "Pod/")).toBe(true);
    expect(edge("Service/", "Pod/")).toBe(true);
  });
});

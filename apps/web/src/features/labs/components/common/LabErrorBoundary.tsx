"use client";

/**
 * Lab errors never break the portal (plan v1.5 §8.2 rule 3): wrap every lab route in this boundary.
 * It never logs terminal data; only the error's name and message go to the console.
 */
import Link from "next/link";
import { Component, type ReactNode } from "react";
import { labsCopy } from "@/components/labs/copy";

interface Props { children: ReactNode; backHref?: string }
interface State { error: Error | null }

export default class LabErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[labs] ${error.name}: ${error.message}`);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div lang="en" role="alert" className="mx-auto my-10 max-w-lg rounded-card bg-surface p-6 text-center shadow-card">
        <p className="text-body text-ink">{labsCopy.common.something_wrong}</p>
        <div className="mt-4 flex justify-center gap-3">
          <button type="button" onClick={() => this.setState({ error: null })} className="rounded-tile border border-brand px-4 py-2 text-brand hover:bg-brand-soft">
            {labsCopy.common.retry}
          </button>
          <Link href={this.props.backHref ?? "/student/labs"} className="rounded-tile bg-action px-4 py-2 text-surface hover:bg-action-hover">
            {labsCopy.common.back_to_labs}
          </Link>
        </div>
      </div>
    );
  }
}

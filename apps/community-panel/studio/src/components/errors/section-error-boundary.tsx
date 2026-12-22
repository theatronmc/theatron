"use client";

import { Component, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/ui/empty-state";

interface SectionErrorBoundaryProps {
  name: string;
  children: ReactNode;
  fallback?: (reset: () => void) => ReactNode;
  onReset?: () => void;
}

/** Keep the draft provider above this boundary so retry only remounts the editor view. */
export class SectionErrorBoundary extends Component<
  SectionErrorBoundaryProps,
  { failed: boolean; reloadPage: boolean }
> {
  state = { failed: false, reloadPage: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, reloadPage: error instanceof Error && error.name === "ChunkLoadError" };
  }

  componentDidCatch(error: Error) {
    console.error(`Error rendering ${this.props.name}`, error);
  }

  private reset = () => {
    this.props.onReset?.();
    this.setState({ failed: false, reloadPage: false });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    // React.lazy caches a rejected import. A new document retries the chunk,
    // and the editor's beforeunload handler still protects a dirty draft.
    if (this.state.reloadPage) {
      return <SectionError name={this.props.name} reset={() => window.location.reload()} reloadPage />;
    }
    return this.props.fallback ? (
      this.props.fallback(this.reset)
    ) : (
      <SectionError name={this.props.name} reset={this.reset} />
    );
  }
}

function SectionError({ name, reset, reloadPage = false }: { name: string; reset: () => void; reloadPage?: boolean }) {
  const t = useTranslations("SectionError");
  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center">
      <EmptyState
        tone="error"
        icon={TriangleAlert}
        title={name}
        description={t("description")}
        onRetry={reset}
        retryLabel={t(reloadPage ? "reloadPage" : "retry")}
      />
    </div>
  );
}

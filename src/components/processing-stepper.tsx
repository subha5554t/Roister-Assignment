import { cn } from "@/lib/utils";

const STEP_TONE: Record<string, string> = {
  completed: "bg-success text-success-foreground",
  current: "bg-processing text-processing-foreground",
  pending: "bg-muted text-muted-foreground",
  failed: "bg-danger text-danger-foreground",
};

export function ProcessingStepper({
  steps,
  currentStep,
}: {
  steps: string[];
  currentStep: string;
}) {
  const totalSteps = steps.length;
  const isLast = currentStep === steps[steps.length - 1] || currentStep === "done";

  const stepElements = steps.map((step, index) => {
    const isCompleted = index < currentStepIndex(steps, currentStep);
    const isCurrent = index === currentStepIndex(steps, currentStep);
    const tone = isCompleted
      ? STEP_TONE.completed
      : isCurrent
        ? STEP_TONE.current
        : STEP_TONE.pending;

    return (
      <div
        key={step}
        className={cn(
          "flex items-center justify-center w-8 h-8 rounded-full border-2",
          isCompleted ? "border-transparent" : "",
          tone,
        )}
      >
        {step}
      </div>
    );
  });

  return (
    <div className="flex space-x-2">
      {stepElements}
    </div>
  );
}

function currentStepIndex(steps: string[], current: string): number {
  const stageOrder: Record<string, number> = {
    import: 0,
    clean: 1,
    company_fit: 2,
    title_fit: 3,
    finalizing: 4,
    done: 5,
    completed: 5,
    completed_with_errors: 5,
  };

  const currentIdx = stageOrder[current] ?? 0;
  let completedCount = 0;
  for (const step of steps) {
    const stepIdx = stageOrder[step] ?? 0;
    if (stepIdx < currentIdx) {
      completedCount++;
    }
  }
  return completedCount;
}

export default ProcessingStepper;

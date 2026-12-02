import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The five stages of the pipeline, in order.
 *
 * The component owns this list on purpose. The previous version took the
 * steps from the caller as display labels ("Company Fit") but looked them up
 * by stage id ("company_fit"), so every label missed the lookup and the
 * component could never tell which step was active.
 */
const STEPS = [
  { id: "import", label: "Import" },
  { id: "clean", label: "Clean" },
  { id: "company_fit", label: "Company Fit" },
  { id: "title_fit", label: "Title Fit" },
  { id: "finalize", label: "Finalize" },
] as const;

/**
 * Where a stage sits in the list.
 *
 * `done` and `completed` are past the last step, which means every step is
 * finished. `finalizing` is the stage the finalize stage runs under.
 */
const STAGE_INDEX: Record<string, number> = {
  import: 0,
  clean: 1,
  company_fit: 2,
  title_fit: 3,
  finalizing: 4,
  finalize: 4,
  done: 5,
  completed: 5,
  completed_with_errors: 5,
};

/**
 * The processing stepper.
 *
 * `docs/UI_SPEC.md` §3: "Done = blue filled circle with ✓; active = blue ring
 * (white fill); pending = gray ring; connecting line blue up to active."
 *
 * The dot carries the state and the label sits underneath it, so nothing has
 * to fit inside a 16px circle.
 */
export function ProcessingStepper({
  currentStep,
  failed = false,
}: {
  currentStep: string;
  failed?: boolean;
}) {
  const activeIndex = STAGE_INDEX[currentStep] ?? 0;
  const allDone = activeIndex >= STEPS.length;

  return (
    <ol className="flex w-full max-w-3xl flex-wrap items-start gap-x-1 gap-y-4">
      {STEPS.map((step, index) => {
        const done = allDone || index < activeIndex;
        const active = !allDone && index === activeIndex;
        // The line is blue up to and including the active step.
        const lineDone = allDone || index <= activeIndex;

        return (
          <li key={step.id} className="flex min-w-22 flex-1 flex-col items-center gap-1.5">
            <div className="flex w-full items-center">
              <span
                aria-hidden="true"
                className={cn(
                  "h-0.5 flex-1",
                  index === 0 ? "hidden" : lineDone ? "bg-primary" : "bg-border",
                )}
              />
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full border-2",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && !failed && "border-primary bg-background",
                  active && failed && "border-danger bg-danger/40",
                  !done && !active && "border-border bg-background",
                )}
              >
                {done ? <Check className="size-2.5" aria-hidden="true" /> : null}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "h-0.5 flex-1",
                  index === STEPS.length - 1
                    ? "hidden"
                    : lineDone
                      ? "bg-primary"
                      : "bg-border",
                )}
              />
            </div>
            <span
              className={cn(
                "text-center text-xs",
                (done || active) ? "text-foreground" : "text-muted-foreground",
                active && "font-medium",
              )}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default ProcessingStepper;

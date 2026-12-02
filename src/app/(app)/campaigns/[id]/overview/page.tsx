"use client";

import { useState, useEffect } from "react";
import { FitBadge } from "@/components/fit-badge";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import ProcessingStepper from "@/components/processing-stepper";

export const dynamic = "force-dynamic";

export default function OverviewPage({
  params,
}: {
  params: { id: string };
}) {
  const { id } = params;
  const [imported, setImported] = useState(0);
  const [totalRows, setTotalRows] = useState(0);
  const [stage, setStage] = useState("import");
  const [status, setStatus] = useState("draft");

  useEffect(() => {
    fetch(`/api/campaigns/${id}/tick`)
      .then((res) => res.json())
      .then((data) => {
        setImported(data.imported ?? 0);
        setTotalRows(data.totalRows ?? 0);
        setStage(data.stage ?? "import");
        setStatus(data.status ?? "draft");
      });
  }, [id]);

  return (
    <div className="p-4">
      <h1 className="text-xl font-semibold">
        {id} — {status}
      </h1>

      <ProcessingStepper
        steps={["Import", "Clean", "Company Fit", "Title Fit", "Finalize"]}
        currentStep={stage}
      />

      <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <div><strong>Total Leads</strong>: {totalRows}</div>
        <div><strong>Imported</strong>: {imported}</div>
        <div><strong>After Cleaning</strong>: {imported}</div>
        <div><strong>Company Fit</strong>: {imported}</div>
      </div>

      <div className="mt-4">
        <Button asChild variant="default" size="sm">
          <ArrowLeft className="mr-2 size-4" aria-hidden="true" /> Back
        </Button>{" "}
        <Button
          asChild
          variant="default"
          size="sm"
          onClick={() => window.location.href = `/campaigns/${id}/tick`}
        >
          <ArrowLeft className="mr-2 size-4" aria-hidden="true" /> Run Tick
        </Button>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import DayRequestQueue from "@/components/DayRequestQueue";
import { usePending } from "@/components/Pending";
import WfhDaily from "@/components/WfhDaily";
import { Segmented } from "@/components/form";

type Tab = "daily" | "late";

export default function WfhReportsPage() {
  const { counts } = usePending();
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "daily";
    return new URLSearchParams(window.location.search).get("tab") === "late" ? "late" : "daily";
  });

  const tabs = (
    <div className="mb-4 md:mb-6">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "daily", label: "Daily plans & reports" },
          { value: "late", label: counts.wfhReports ? `Late reports (${counts.wfhReports})` : "Late reports" },
        ]}
      />
    </div>
  );

  if (tab === "daily") return <WfhDaily tabs={tabs} />;
  return (
    <>
      <DayRequestQueue
        kinds={["WFH_REPORT"]}
        title="WFH reports"
        subtitle="Reports sent late for WFH days. Approving one turns that absent day back into present."
        emptyText="Missing WFH reports people send will appear here."
        approvedText="report approved, the day counts as present"
        longText
        tabs={tabs}
      />
    </>
  );
}

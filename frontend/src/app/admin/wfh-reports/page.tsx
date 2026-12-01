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
          { value: "late", label: counts.wfhReports ? `Report requests (${counts.wfhReports})` : "Report requests" },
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
        subtitle="Missing or corrected work reports. Approving one saves it as that day's report, and a WFH day marked absent for no report becomes present."
        emptyText="Late or corrected work reports people send will appear here."
        approvedText="report approved and saved for that day"
        longText
        tabs={tabs}
      />
    </>
  );
}

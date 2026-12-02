import { ProjectSpinner } from "./ui/ProjectSpinner";
import { SelectBox } from "./ui/SelectBox";
import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Area,AreaChart,Bar,BarChart,CartesianGrid,Legend,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {api} from "../lib/api";
import {apiHooks} from "../lib/generated-api";
const stages=[["done","Done","var(--chart-main)"],["review","In review","var(--chart-secondary)"],["active","In progress","var(--chart-active)"],["todo","To do","var(--chart-todo)"],["backlog","Backlog","var(--chart-backlog)"]] as const;
export default function Reports({project}:{project:string}){
    const [sprint,setSprint]=useState("");const [view,setView]=useState("Flow");
  const sprints=useQuery({queryKey:["report-sprints",project],queryFn:()=>api.sprints.list(project)});
  const velocity=useQuery({
    queryKey:["report-velocity",project],
    queryFn:()=>api.reports.velocity(project),
    enabled:Boolean(project && api.reports?.velocity),
  });
  const createdVsResolved=useQuery({
    queryKey:["report-created-vs-resolved",project],
    queryFn:()=>api.reports.createdVsResolved(project),
    enabled:Boolean(project && api.reports?.createdVsResolved),
  });
  const rows=apiHooks.useQuery("get","/api/v1/projects/{project}/report",{params:{path:{project},query:sprint?{sprint_id:sprint}:{}}});
  const baseRows = rows.data ?? [];
  const data = baseRows.map((r, idx) => {
    const windowSlice = baseRows.slice(Math.max(0, idx - 6), idx + 1).map(item => item.cycle_days).filter((v): v is number => typeof v === "number");
    const rolling_cycle_days = windowSlice.length
      ? Number((windowSlice.reduce((sum, v) => sum + v, 0) / windowSlice.length).toFixed(2))
      : null;
    return { ...r, remaining: r.backlog + r.todo + r.active + r.review, rolling_cycle_days };
  });
  const series: {key: keyof (typeof data)[number]; name: string}[] = view === "Flow"
    ? stages.map(([key,name]) => ({key,name}))
    : view === "Burndown" ? [{key:"remaining", name:"Open issues"}]
    : view === "Control Chart" ? [{key:"cycle_days", name:"Daily cycle time (days)"}, {key:"rolling_cycle_days", name:"7-day rolling avg (days)"}]
    : [{key:"lead_days", name:"Lead time (days)"}, {key:"cycle_days", name:"Cycle time (days)"}];
  const tick = {fill:"hsl(var(--muted-foreground))", fontSize:12};
  const tooltipStyle = {backgroundColor:"hsl(var(--popover))",color:"hsl(var(--popover-foreground))",borderColor:"hsl(var(--border))",borderRadius:"0.75rem",boxShadow:"var(--shadow-md)"};
  const axes = <>
    <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 4"/>
    <XAxis dataKey="day" tick={tick} tickLine={false} minTickGap={28} tickFormatter={day => String(day).slice(5)}/>
    <YAxis tick={tick} width={40} axisLine={false} tickLine={false} allowDecimals={view === "Lead and cycle time"}/>
    <Tooltip contentStyle={tooltipStyle}
      itemStyle={{color:"hsl(var(--foreground))"}}/>
    <Legend wrapperStyle={{fontSize:12}}/>
  </>;
  return <section className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold tracking-tight text-foreground">{"Project reports"}</h2>
      <div className="flex flex-wrap gap-2"><SelectBox aria-label="Chart" value={view} onChange={e=>setView(e.target.value)}>
        <option value="Flow">Cumulative Flow (CFD)</option>
        <option value="Burndown">Burndown</option>
        <option value="Lead and cycle time">Lead and cycle time</option>
        <option value="Control Chart">Control Chart (rolling cycle time)</option>
        <option value="Created vs. Resolved">Created vs. Resolved</option>
      </SelectBox>
      <SelectBox aria-label="Report sprint" value={sprint} onChange={e=>setSprint(e.target.value)}><option value="">{"All project issues"}</option>{sprints.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</SelectBox></div>
    </div>
    {sprints.isError && <p role="alert" className="text-sm">Could not load sprint choices. <button type="button" className="underline" onClick={() => void sprints.refetch()}>Retry sprints</button></p>}
    <p className="text-xs text-muted-foreground">{view==="Flow"?"Cumulative Flow Diagram: issues in each workflow category at the end of each UTC day.":view==="Burndown"?"Remaining open issues. Select a sprint to track its changing scope.":view==="Control Chart"?"Cycle time per day plotted against its 7-day rolling average to spot delivery drift and outliers.":view==="Created vs. Resolved"?"Daily comparison of newly created vs. resolved issues over time.":"Daily averages for first completions. Lead time starts at creation. Cycle time starts at first entry into In Progress."} History starts when tracking was enabled and shows up to 90 days.</p>
    {view === "Created vs. Resolved" ? (
      createdVsResolved.isError ? (
        <button type="button" className="text-sm text-primary underline" onClick={() => void createdVsResolved.refetch()}>Retry Created vs. Resolved</button>
      ) : createdVsResolved.isPending ? (
        <ProjectSpinner size="sm" message="Loading Created vs. Resolved report." />
      ) : !createdVsResolved.data?.length ? (
        <p className="py-8 text-sm text-muted-foreground">No created or resolved issue history yet.</p>
      ) : (
        <div className="min-w-0 space-y-3">
          <ResponsiveContainer key="created-vs-resolved" className="motion-report" width="100%" height={280}>
            <LineChart data={createdVsResolved.data} accessibilityLayer margin={{ left: 0, right: 12 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 4" />
              <XAxis dataKey="day" tick={tick} tickLine={false} minTickGap={28} tickFormatter={day => String(day).slice(5)} />
              <YAxis tick={tick} width={40} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: "hsl(var(--foreground))" }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line dataKey="created" name="Created" stroke="var(--chart-secondary)" strokeWidth={2.5} dot={{ r: 2 }} isAnimationActive={false} />
              <Line dataKey="resolved" name="Resolved" stroke="var(--chart-main)" strokeWidth={2.5} dot={{ r: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )
    ) : rows.isError?<button type="button" onClick={()=>rows.refetch()}>Retry report</button>:rows.isPending?<ProjectSpinner size="sm" message={"Loading report."}/>:!data.length?(
      <p className="py-8 text-sm text-muted-foreground">No recorded history yet.</p>
    ):
    <div className="min-w-0 space-y-3">
      <ResponsiveContainer key={view} className="motion-report" width="100%" height={280}>
        {view==="Flow" ? (
          <AreaChart data={data} accessibilityLayer margin={{left: 0, right: 12}}>
            {axes}
            {stages.map(([key,name,color]) => (
              <Area key={key} dataKey={key} name={name} stackId="all" stroke={color}
                fill={color} fillOpacity={0.72} isAnimationActive={false}/>
            ))}
          </AreaChart>
        ) : (
          <LineChart data={data} accessibilityLayer margin={{left: 0, right: 12}}>
            {axes}
            {series.map(({key,name}, index) => (
              <Line key={key} dataKey={key} name={name} stroke={index ? "var(--chart-secondary)" : "var(--chart-main)"}
                strokeWidth={2.5} strokeDasharray={index ? "6 3" : undefined}
                dot={{r: 2}} isAnimationActive={false}/>
            ))}
          </LineChart>
        )}
      </ResponsiveContainer>
      <details className="text-sm">
        <summary className="cursor-pointer py-2 font-medium">View chart data</summary>
        <div className="max-h-72 overflow-auto" role="region" aria-label="Daily report values" tabIndex={0}>
          <table className="w-full border-collapse text-right tabular-nums">
            <caption className="sr-only">{view} daily values</caption>
            <thead className="sticky top-0 bg-card"><tr><th scope="col" className="p-2 text-left">Date (UTC)</th>
              {series.map(({key,name}) => <th scope="col" className="p-2" key={key}>{name}</th>)}
            </tr></thead>
            <tbody>{data.map(row => <tr key={row.day} className="border-t border-border">
              <th scope="row" className="whitespace-nowrap p-2 text-left font-normal">{row.day}</th>
              {series.map(({key}) => <td key={key} className="p-2">{row[key] ?? "—"}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>}
    {view !== "Created vs. Resolved" && createdVsResolved.data && createdVsResolved.data.length > 0 && (
      <div className="min-w-0 space-y-2 border-t border-border/75 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">Created vs. Resolved</h3>
          <span className="text-xs text-muted-foreground">Daily created vs. resolved issues</span>
        </div>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={createdVsResolved.data} accessibilityLayer margin={{ left: 0, right: 12 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 4" />
            <XAxis dataKey="day" tick={tick} tickLine={false} minTickGap={28} tickFormatter={day => String(day).slice(5)} />
            <YAxis tick={tick} width={40} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: "hsl(var(--foreground))" }} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line dataKey="created" name="Created" stroke="var(--chart-secondary)" strokeWidth={2.5} dot={{ r: 2 }} isAnimationActive={false} />
            <Line dataKey="resolved" name="Resolved" stroke="var(--chart-main)" strokeWidth={2.5} dot={{ r: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    )}
    {velocity.data && velocity.data.length > 0 && (
      <div className="min-w-0 space-y-2 border-t border-border/75 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">Historical sprint velocity</h3>
          <span className="text-xs text-muted-foreground">Committed vs. completed story points</span>
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={velocity.data} accessibilityLayer margin={{ left: 0, right: 12 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 4" />
            <XAxis dataKey="sprint_name" tick={tick} tickLine={false} />
            <YAxis tick={tick} width={40} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip
              contentStyle={{
                backgroundColor: "hsl(var(--popover))",
                color: "hsl(var(--popover-foreground))",
                borderColor: "hsl(var(--border))",
                borderRadius: "0.75rem",
                boxShadow: "var(--shadow-md)",
              }}
              itemStyle={{ color: "hsl(var(--foreground))" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="committed_points" name="Committed pts" fill="var(--chart-secondary)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="completed_points" name="Completed pts" fill="var(--chart-main)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    )}
    </section>;
}

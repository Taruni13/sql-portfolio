import { useState, useEffect, useRef } from "react";

const QUERIES = [
  {
    id: "q01",
    title: "Top 5 Customers by Revenue",
    difficulty: "Intermediate",
    category: "Revenue Analysis",
    business_question: "Which customers are driving the most revenue, and what is their contribution to total?",
    context: "Used at Super 8 to identify high-value booking channels and prioritize reconciliation efforts.",
    sql: `-- Top 5 customers by total revenue with % contribution
SELECT
  customer_id,
  customer_name,
  SUM(revenue)                                      AS total_revenue,
  ROUND(
    SUM(revenue) * 100.0 / SUM(SUM(revenue)) OVER (),
    2
  )                                                 AS pct_of_total,
  RANK() OVER (ORDER BY SUM(revenue) DESC)          AS revenue_rank
FROM orders
WHERE order_date >= DATE_TRUNC('year', CURRENT_DATE)
GROUP BY customer_id, customer_name
ORDER BY total_revenue DESC
LIMIT 5;`,
    insight: "Window function calculates each customer's % share of total revenue in a single pass — no subquery needed. RANK() handles ties correctly unlike ROW_NUMBER().",
    tags: ["Window Functions", "Aggregation", "RANK()"],
  },
  {
    id: "q02",
    title: "Month-over-Month Revenue Growth",
    difficulty: "Intermediate",
    category: "Revenue Analysis",
    business_question: "How is revenue trending month over month, and which months show the sharpest acceleration or decline?",
    context: "Built for seasonal demand forecasting at Super 8 to detect revenue leakage patterns across booking periods.",
    sql: `-- MoM revenue growth with trend classification
WITH monthly_revenue AS (
  SELECT
    DATE_TRUNC('month', order_date)   AS month,
    SUM(revenue)                      AS total_revenue
  FROM orders
  GROUP BY 1
),
with_growth AS (
  SELECT
    month,
    total_revenue,
    LAG(total_revenue) OVER (ORDER BY month) AS prev_month_revenue,
    ROUND(
      (total_revenue - LAG(total_revenue) OVER (ORDER BY month))
      * 100.0 / NULLIF(LAG(total_revenue) OVER (ORDER BY month), 0),
      2
    ) AS mom_growth_pct
  FROM monthly_revenue
)
SELECT
  TO_CHAR(month, 'Mon YYYY')          AS period,
  total_revenue,
  prev_month_revenue,
  mom_growth_pct,
  CASE
    WHEN mom_growth_pct >  10 THEN '🟢 Strong Growth'
    WHEN mom_growth_pct >   0 THEN '🟡 Moderate Growth'
    WHEN mom_growth_pct IS NULL THEN '⬜ Baseline'
    ELSE                            '🔴 Decline'
  END                                 AS trend
FROM with_growth
ORDER BY month;`,
    insight: "LAG() compares each month to the previous. NULLIF prevents division-by-zero on first month. CTE keeps logic readable and auditable — no nested subqueries.",
    tags: ["CTE", "LAG()", "Date Functions", "CASE WHEN"],
  },
  {
    id: "q03",
    title: "Detecting Billing Discrepancies",
    difficulty: "Advanced",
    category: "Data Quality",
    business_question: "Which booking channels show consistent variance between reported and deposited amounts — and what is the cumulative financial impact?",
    context: "Directly mirrors the Super 8 billing audit that uncovered $50K in revenue leakage across OTA channels.",
    sql: `-- Identify systemic billing discrepancies by channel
WITH channel_variance AS (
  SELECT
    b.channel_name,
    b.booking_date,
    b.reported_amount,
    ar.deposited_amount,
    (b.reported_amount - ar.deposited_amount)       AS variance,
    ABS(b.reported_amount - ar.deposited_amount)
      / NULLIF(b.reported_amount, 0) * 100          AS variance_pct
  FROM bookings b
  LEFT JOIN accounts_receivable ar
    ON b.transaction_id = ar.transaction_id
    AND b.booking_date  = ar.deposit_date
),
channel_summary AS (
  SELECT
    channel_name,
    COUNT(*)                                        AS total_transactions,
    COUNT(CASE WHEN variance <> 0 THEN 1 END)       AS error_count,
    ROUND(
      COUNT(CASE WHEN variance <> 0 THEN 1 END)
      * 100.0 / COUNT(*), 2
    )                                               AS error_rate_pct,
    SUM(variance)                                   AS total_variance,
    AVG(variance_pct)                               AS avg_variance_pct
  FROM channel_variance
  GROUP BY channel_name
)
SELECT
  channel_name,
  total_transactions,
  error_count,
  error_rate_pct,
  ROUND(total_variance, 2)                          AS revenue_at_risk,
  ROUND(avg_variance_pct, 2)                        AS avg_variance_pct,
  CASE
    WHEN error_rate_pct > 10 THEN '🔴 CRITICAL — Immediate Review'
    WHEN error_rate_pct >  5 THEN '🟡 WARNING — Monitor Closely'
    ELSE                         '🟢 STABLE'
  END                                               AS risk_flag
FROM channel_summary
ORDER BY revenue_at_risk DESC;`,
    insight: "LEFT JOIN catches missing deposits (nulls = unmatched transactions). Error rate threshold flags channels requiring immediate action. This exact pattern found $50K in billing errors.",
    tags: ["LEFT JOIN", "CTE", "Data Audit", "Financial Analysis"],
  },
  {
    id: "q04",
    title: "Customer Churn Risk Scoring",
    difficulty: "Advanced",
    category: "Predictive Analysis",
    business_question: "Which customers show behavioral signals of churn risk, and how do we prioritize outreach?",
    context: "Built for CRM analysis at Springer Capital to score 75,000+ HubSpot contacts by engagement health.",
    sql: `-- Churn risk scoring based on recency, frequency, engagement
WITH customer_activity AS (
  SELECT
    customer_id,
    MAX(activity_date)                              AS last_active,
    COUNT(DISTINCT activity_date)                   AS active_days,
    COUNT(*)                                        AS total_interactions,
    DATEDIFF('day', MAX(activity_date), CURRENT_DATE) AS days_since_active
  FROM customer_events
  WHERE activity_date >= CURRENT_DATE - INTERVAL '180 days'
  GROUP BY customer_id
),
rfm_scores AS (
  SELECT
    customer_id,
    days_since_active,
    active_days,
    total_interactions,
    NTILE(5) OVER (ORDER BY days_since_active ASC)  AS recency_score,
    NTILE(5) OVER (ORDER BY active_days DESC)       AS frequency_score,
    NTILE(5) OVER (ORDER BY total_interactions DESC) AS engagement_score
  FROM customer_activity
)
SELECT
  customer_id,
  days_since_active,
  recency_score,
  frequency_score,
  engagement_score,
  ROUND(
    (recency_score * 0.5 + frequency_score * 0.3 + engagement_score * 0.2),
    2
  )                                                 AS churn_risk_score,
  CASE
    WHEN (recency_score * 0.5 + frequency_score * 0.3 + engagement_score * 0.2) >= 4
      THEN '🔴 HIGH RISK — Immediate Outreach'
    WHEN (recency_score * 0.5 + frequency_score * 0.3 + engagement_score * 0.2) >= 3
      THEN '🟡 MEDIUM RISK — Schedule Touch'
    ELSE '🟢 LOW RISK — Monitor'
  END                                               AS churn_segment
FROM rfm_scores
ORDER BY churn_risk_score DESC;`,
    insight: "NTILE(5) creates quintile scores without hardcoded thresholds — adapts to any dataset size. Weighted scoring (50/30/20) prioritizes recency as the strongest churn signal.",
    tags: ["NTILE()", "RFM Analysis", "Scoring Model", "Window Functions"],
  },
  {
    id: "q05",
    title: "Running Total & 7-Day Moving Average",
    difficulty: "Intermediate",
    category: "Time Series",
    business_question: "What does smoothed daily revenue look like, and how does it compare to the running total for the month?",
    context: "Used for occupancy and revenue trend reporting at Super 8 to separate signal from daily noise.",
    sql: `-- Daily revenue with 7-day moving average and running monthly total
SELECT
  sale_date,
  daily_revenue,
  ROUND(
    AVG(daily_revenue) OVER (
      ORDER BY sale_date
      ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
    ), 2
  )                                                 AS moving_avg_7d,
  SUM(daily_revenue) OVER (
    PARTITION BY DATE_TRUNC('month', sale_date)
    ORDER BY sale_date
  )                                                 AS running_monthly_total,
  ROUND(
    daily_revenue - AVG(daily_revenue) OVER (
      ORDER BY sale_date
      ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
    ), 2
  )                                                 AS variance_from_avg
FROM daily_sales
ORDER BY sale_date;`,
    insight: "ROWS BETWEEN 6 PRECEDING AND CURRENT ROW creates a true 7-day window. PARTITION BY month resets the running total each month. Both window calculations run in a single table scan.",
    tags: ["Moving Average", "ROWS BETWEEN", "PARTITION BY", "Time Series"],
  },
  {
    id: "q06",
    title: "Duplicate Detection & Data Quality Audit",
    difficulty: "Intermediate",
    category: "Data Quality",
    business_question: "Where are duplicates concentrated in the CRM, which records are the safest to remove, and what is the total data quality impact?",
    context: "Applied to 75,000+ HubSpot CRM records at Springer Capital — reduced noise by 25% and improved data reliability by 40%.",
    sql: `-- Full duplicate audit with safe deduplication strategy
WITH duplicate_groups AS (
  SELECT
    email,
    COUNT(*)                                        AS duplicate_count,
    MIN(created_at)                                 AS earliest_record,
    MAX(last_activity_date)                         AS most_recent_activity,
    MAX(CASE WHEN phone IS NOT NULL THEN 1 ELSE 0 END) AS has_phone,
    MAX(CASE WHEN company IS NOT NULL THEN 1 ELSE 0 END) AS has_company
  FROM crm_contacts
  GROUP BY email
  HAVING COUNT(*) > 1
),
records_to_keep AS (
  SELECT DISTINCT ON (email)
    contact_id,
    email,
    created_at,
    last_activity_date
  FROM crm_contacts
  WHERE email IN (SELECT email FROM duplicate_groups)
  ORDER BY email, last_activity_date DESC NULLS LAST
)
SELECT
  dg.email,
  dg.duplicate_count,
  dg.most_recent_activity,
  dg.has_phone,
  dg.has_company,
  rtk.contact_id                                    AS record_to_keep,
  dg.duplicate_count - 1                            AS records_to_remove
FROM duplicate_groups dg
JOIN records_to_keep rtk USING (email)
ORDER BY dg.duplicate_count DESC;`,
    insight: "DISTINCT ON (PostgreSQL) keeps only the most recently active record per email. The strategy preserves the richest record, not just the oldest. Audit-safe — shows exactly which ID to keep before any deletes.",
    tags: ["DISTINCT ON", "Data Deduplication", "CRM Analytics", "Data Quality"],
  },
  {
    id: "q07",
    title: "Department KPI Variance Report",
    difficulty: "Advanced",
    category: "Business Intelligence",
    business_question: "Which departments are hitting their KPI targets, which are underperforming, and by how much?",
    context: "Built for Springer Capital leadership dashboard — replaced manual Excel reports and reduced reporting effort by 65%.",
    sql: `-- Department KPI performance vs target with variance analysis
WITH actuals AS (
  SELECT
    department,
    kpi_name,
    SUM(actual_value)                               AS actual
  FROM kpi_actuals
  WHERE reporting_period = DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month')
  GROUP BY department, kpi_name
),
targets AS (
  SELECT
    department,
    kpi_name,
    target_value                                    AS target
  FROM kpi_targets
  WHERE period = DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month')
),
performance AS (
  SELECT
    a.department,
    a.kpi_name,
    a.actual,
    t.target,
    ROUND(a.actual - t.target, 2)                   AS absolute_variance,
    ROUND((a.actual - t.target) / NULLIF(t.target, 0) * 100, 2) AS variance_pct,
    ROUND(a.actual / NULLIF(t.target, 0) * 100, 2)  AS attainment_pct
  FROM actuals a
  JOIN targets t USING (department, kpi_name)
)
SELECT
  department,
  kpi_name,
  actual,
  target,
  absolute_variance,
  variance_pct,
  attainment_pct,
  CASE
    WHEN attainment_pct >= 100 THEN '🟢 ON TARGET'
    WHEN attainment_pct >=  80 THEN '🟡 NEAR TARGET'
    ELSE                            '🔴 BELOW TARGET'
  END                                               AS status,
  RANK() OVER (
    PARTITION BY kpi_name
    ORDER BY attainment_pct DESC
  )                                                 AS dept_rank
FROM performance
ORDER BY department, attainment_pct;`,
    insight: "RANK() OVER PARTITION BY compares each department against peers on the same KPI — shows relative performance, not just absolute. NULLIF prevents division errors on zero-target edge cases.",
    tags: ["KPI Reporting", "RANK()", "PARTITION BY", "Variance Analysis"],
  },
  {
    id: "q08",
    title: "Cohort Retention Analysis",
    difficulty: "Advanced",
    category: "Predictive Analysis",
    business_question: "Of customers acquired in each monthly cohort, what percentage are still active at 30, 60, and 90 days?",
    context: "Standard retention analysis for any SaaS or subscription business — shows long-term customer value by acquisition period.",
    sql: `-- Cohort retention at 30 / 60 / 90 days
WITH cohorts AS (
  SELECT
    customer_id,
    DATE_TRUNC('month', first_purchase_date)        AS cohort_month
  FROM customers
),
activity AS (
  SELECT DISTINCT
    customer_id,
    DATE_TRUNC('month', activity_date)              AS active_month
  FROM customer_events
),
cohort_activity AS (
  SELECT
    c.cohort_month,
    DATEDIFF('month', c.cohort_month, a.active_month) AS months_since_acquisition,
    COUNT(DISTINCT c.customer_id)                   AS active_customers
  FROM cohorts c
  JOIN activity a USING (customer_id)
  GROUP BY 1, 2
),
cohort_sizes AS (
  SELECT cohort_month, COUNT(*) AS cohort_size
  FROM cohorts
  GROUP BY 1
)
SELECT
  ca.cohort_month,
  cs.cohort_size,
  MAX(CASE WHEN months_since_acquisition = 0
    THEN ROUND(active_customers * 100.0 / cs.cohort_size, 1) END) AS month_0_pct,
  MAX(CASE WHEN months_since_acquisition = 1
    THEN ROUND(active_customers * 100.0 / cs.cohort_size, 1) END) AS month_1_pct,
  MAX(CASE WHEN months_since_acquisition = 2
    THEN ROUND(active_customers * 100.0 / cs.cohort_size, 1) END) AS month_2_pct,
  MAX(CASE WHEN months_since_acquisition = 3
    THEN ROUND(active_customers * 100.0 / cs.cohort_size, 1) END) AS month_3_pct
FROM cohort_activity ca
JOIN cohort_sizes cs USING (cohort_month)
GROUP BY ca.cohort_month, cs.cohort_size
ORDER BY ca.cohort_month;`,
    insight: "Pivot using MAX(CASE WHEN) converts rows to columns without needing database-specific PIVOT syntax — works across MySQL, PostgreSQL, BigQuery, and Snowflake.",
    tags: ["Cohort Analysis", "Retention", "Pivoting", "CASE WHEN"],
  },
  {
    id: "q09",
    title: "ETL Data Validation Framework",
    difficulty: "Advanced",
    category: "Data Engineering",
    business_question: "Before loading transformed data, which records fail quality checks — and what is the failure breakdown by rule?",
    context: "Validation layer built into Springer Capital pipelines — caught data anomalies before they reached leadership dashboards.",
    sql: `-- Pre-load data validation with rule-based failure tagging
WITH validation_checks AS (
  SELECT
    record_id,
    source_system,
    email,
    phone,
    revenue,
    created_at,
    -- Rule 1: Missing critical fields
    CASE WHEN email IS NULL OR phone IS NULL
      THEN 'FAIL: Missing contact fields' END       AS rule_1,
    -- Rule 2: Invalid email format
    CASE WHEN email NOT LIKE '%@%.%'
      THEN 'FAIL: Invalid email format' END         AS rule_2,
    -- Rule 3: Negative revenue
    CASE WHEN revenue < 0
      THEN 'FAIL: Negative revenue value' END       AS rule_3,
    -- Rule 4: Future created date
    CASE WHEN created_at > CURRENT_TIMESTAMP
      THEN 'FAIL: Future timestamp' END             AS rule_4,
    -- Rule 5: Duplicate email
    CASE WHEN COUNT(*) OVER (PARTITION BY email) > 1
      THEN 'FAIL: Duplicate email' END              AS rule_5
  FROM staging_records
),
flagged AS (
  SELECT
    record_id,
    source_system,
    COALESCE(rule_1, rule_2, rule_3, rule_4, rule_5) AS first_failure,
    (CASE WHEN rule_1 IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN rule_2 IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN rule_3 IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN rule_4 IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN rule_5 IS NOT NULL THEN 1 ELSE 0 END) AS failure_count
  FROM validation_checks
)
SELECT
  source_system,
  COUNT(*)                                          AS total_records,
  SUM(CASE WHEN failure_count = 0 THEN 1 ELSE 0 END) AS passed,
  SUM(CASE WHEN failure_count > 0 THEN 1 ELSE 0 END) AS failed,
  ROUND(
    SUM(CASE WHEN failure_count > 0 THEN 1 ELSE 0 END)
    * 100.0 / COUNT(*), 2
  )                                                 AS failure_rate_pct
FROM flagged
GROUP BY source_system
ORDER BY failure_rate_pct DESC;`,
    insight: "Rule-based validation catches issues before they reach production. Counting failures per record identifies the most corrupted records for quarantine. This pattern scales to any number of validation rules.",
    tags: ["Data Validation", "ETL", "Data Quality", "Pipeline"],
  },
  {
    id: "q10",
    title: "Executive Revenue Summary",
    difficulty: "Advanced",
    category: "Business Intelligence",
    business_question: "What is the complete revenue picture — current period, prior period, YoY growth, and forecast — in a single executive-ready output?",
    context: "Final output layer for Super 8 senior management dashboard — reduced reporting turnaround by 40%.",
    sql: `-- Single-query executive revenue summary
WITH date_spine AS (
  SELECT
    DATE_TRUNC('month', CURRENT_DATE)               AS current_month,
    DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month') AS prior_month,
    DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 year')  AS same_month_ly
),
period_revenue AS (
  SELECT
    DATE_TRUNC('month', order_date)                 AS period,
    SUM(revenue)                                    AS total_revenue,
    COUNT(DISTINCT customer_id)                     AS unique_customers,
    ROUND(SUM(revenue) / COUNT(DISTINCT customer_id), 2) AS revenue_per_customer
  FROM orders
  WHERE order_date >= (SELECT same_month_ly FROM date_spine)
  GROUP BY 1
)
SELECT
  TO_CHAR(cm.period, 'Mon YYYY')                    AS current_period,
  cm.total_revenue                                  AS current_revenue,
  pm.total_revenue                                  AS prior_month_revenue,
  ly.total_revenue                                  AS same_month_last_year,
  ROUND(
    (cm.total_revenue - pm.total_revenue)
    / NULLIF(pm.total_revenue, 0) * 100, 2
  )                                                 AS mom_growth_pct,
  ROUND(
    (cm.total_revenue - ly.total_revenue)
    / NULLIF(ly.total_revenue, 0) * 100, 2
  )                                                 AS yoy_growth_pct,
  cm.unique_customers,
  cm.revenue_per_customer,
  ROUND(cm.total_revenue * 1.05, 2)                 AS conservative_forecast,
  ROUND(cm.total_revenue * 1.12, 2)                 AS optimistic_forecast
FROM period_revenue cm
JOIN period_revenue pm ON pm.period = (SELECT prior_month    FROM date_spine)
JOIN period_revenue ly ON ly.period = (SELECT same_month_ly  FROM date_spine)
WHERE cm.period = (SELECT current_month FROM date_spine);`,
    insight: "date_spine CTE calculates all reference periods once — no repeated date logic. Self-joining period_revenue pulls current, prior, and YoY in a single scan. Forecast columns give leadership an immediate decision anchor.",
    tags: ["Executive Reporting", "YoY Analysis", "Self-Join", "CTE"],
  },
];

const CATEGORIES = [...new Set(QUERIES.map((q) => q.category))];
const DIFFICULTIES = ["All", "Intermediate", "Advanced"];

const DIFF_COLOR = {
  Intermediate: { bg: "#1A2A1A", border: "#2D5A27", text: "#4ADE80" },
  Advanced: { bg: "#2A1A1A", border: "#5A2727", text: "#F87171" },
};

const CAT_COLORS = {
  "Revenue Analysis": "#F59E0B",
  "Data Quality": "#06B6D4",
  "Predictive Analysis": "#A855F7",
  "Time Series": "#10B981",
  "Business Intelligence": "#3B82F6",
  "Data Engineering": "#F97316",
};

function TypewriterText({ text, speed = 12 }) {
  const [displayed, setDisplayed] = useState("");
  useEffect(() => {
    setDisplayed("");
    let i = 0;
    const interval = setInterval(() => {
      if (i < text.length) {
        setDisplayed(text.slice(0, i + 1));
        i++;
      } else clearInterval(interval);
    }, speed);
    return () => clearInterval(interval);
  }, [text]);
  return <span>{displayed}</span>;
}

function SQLHighlight({ code }) {
  const keywords = ["SELECT", "FROM", "WHERE", "JOIN", "LEFT", "INNER", "GROUP BY", "ORDER BY", "HAVING", "WITH", "AS", "ON", "AND", "OR", "NOT", "IN", "IS", "NULL", "CASE", "WHEN", "THEN", "ELSE", "END", "DISTINCT", "PARTITION BY", "OVER", "ROWS", "BETWEEN", "PRECEDING", "CURRENT ROW", "LIMIT", "COUNT", "SUM", "AVG", "MAX", "MIN", "ROUND", "RANK", "LAG", "LEAD", "NTILE", "COALESCE", "NULLIF", "DATE_TRUNC", "INTERVAL", "DATEDIFF", "USING"];

  const lines = code.split("\n");
  return (
    <div style={{ fontFamily: "'JetBrains Mono', 'Fira Code', monospace", fontSize: 12.5, lineHeight: 1.8 }}>
      {lines.map((line, li) => {
        const isComment = line.trim().startsWith("--");
        if (isComment) {
          return (
            <div key={li}>
              <span style={{ color: "#6A9955" }}>{line}</span>
              {"\n"}
            </div>
          );
        }
        let parts = [{ text: line, type: "normal" }];
        keywords.forEach((kw) => {
          parts = parts.flatMap((part) => {
            if (part.type !== "normal") return [part];
            const regex = new RegExp(`(\\b${kw}\\b)`, "g");
            const split = part.text.split(regex);
            return split.map((s) => ({
              text: s,
              type: s === kw ? "keyword" : "normal",
            }));
          });
        });
        return (
          <div key={li}>
            {parts.map((p, pi) => (
              <span key={pi} style={{
                color: p.type === "keyword" ? "#569CD6"
                  : p.text.match(/^'.*'$/) ? "#CE9178"
                  : p.text.match(/^\d+(\.\d+)?$/) ? "#B5CEA8"
                  : "#D4D4D4",
              }}>
                {p.text}
              </span>
            ))}
            {"\n"}
          </div>
        );
      })}
    </div>
  );
}

export default function SQLPortfolio() {
  const [activeQuery, setActiveQuery] = useState(null);
  const [filterCat, setFilterCat] = useState("All");
  const [filterDiff, setFilterDiff] = useState("All");
  const [copied, setCopied] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const codeRef = useRef(null);

  const filtered = QUERIES.filter((q) => {
    const matchCat = filterCat === "All" || q.category === filterCat;
    const matchDiff = filterDiff === "All" || q.difficulty === filterDiff;
    const matchSearch = searchTerm === "" ||
      q.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      q.tags.some((t) => t.toLowerCase().includes(searchTerm.toLowerCase()));
    return matchCat && matchDiff && matchSearch;
  });

  const handleCopy = () => {
    if (activeQuery) {
      navigator.clipboard.writeText(activeQuery.sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div style={{
      minHeight: "100vh",
      background: "#0D1117",
      color: "#C9D1D9",
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      display: "flex",
      flexDirection: "column",
    }}>
      {/* Top Bar */}
      <div style={{
        background: "#161B22",
        borderBottom: "1px solid #30363D",
        padding: "0 24px",
        display: "flex",
        alignItems: "center",
        gap: 0,
        height: 44,
        position: "sticky",
        top: 0,
        zIndex: 200,
      }}>
        <div style={{ display: "flex", gap: 6, marginRight: 20 }}>
          {["#FF5F57", "#FEBC2E", "#28C840"].map((c, i) => (
            <div key={i} style={{ width: 12, height: 12, borderRadius: "50%", background: c }} />
          ))}
        </div>
        <div style={{
          flex: 1,
          textAlign: "center",
          fontSize: 12,
          color: "#8B949E",
          letterSpacing: 0.5,
        }}>
          taruni-atodariya / sql-portfolio — <span style={{ color: "#C9D1D9" }}>10 queries</span>
        </div>
        <div style={{ fontSize: 11, color: "#3FB950", letterSpacing: 1 }}>
          ● LIVE
        </div>
      </div>

      <div style={{ display: "flex", flex: 1, height: "calc(100vh - 44px)" }}>
        {/* Sidebar */}
        <div style={{
          width: 320,
          minWidth: 320,
          background: "#161B22",
          borderRight: "1px solid #30363D",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}>
          {/* Profile */}
          <div style={{ padding: "20px 20px 16px", borderBottom: "1px solid #21262D" }}>
            <div style={{ fontSize: 11, color: "#3FB950", letterSpacing: 2, marginBottom: 6 }}>
              $ whoami
            </div>
            <div style={{ fontSize: 15, color: "#F0F6FC", fontWeight: 700, letterSpacing: -0.3 }}>
              Taruni Atodariya
            </div>
            <div style={{ fontSize: 11, color: "#8B949E", marginTop: 3 }}>
              Data Analyst · BA · BI Engineer
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
              {["SQL", "Python", "Power BI", "BigQuery"].map((t) => (
                <span key={t} style={{
                  fontSize: 10,
                  background: "#21262D",
                  border: "1px solid #30363D",
                  borderRadius: 4,
                  padding: "2px 8px",
                  color: "#8B949E",
                  letterSpacing: 0.5,
                }}>
                  {t}
                </span>
              ))}
            </div>
          </div>

          {/* Search */}
          <div style={{ padding: "12px 16px", borderBottom: "1px solid #21262D" }}>
            <input
              placeholder="/ search queries or tags..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{
                width: "100%",
                background: "#0D1117",
                border: "1px solid #30363D",
                borderRadius: 6,
                padding: "7px 12px",
                color: "#C9D1D9",
                fontSize: 12,
                fontFamily: "inherit",
                outline: "none",
                boxSizing: "border-box",
              }}
            />
          </div>

          {/* Filters */}
          <div style={{ padding: "10px 16px", borderBottom: "1px solid #21262D" }}>
            <div style={{ fontSize: 10, color: "#8B949E", letterSpacing: 2, marginBottom: 8 }}>
              CATEGORY
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {["All", ...CATEGORIES].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setFilterCat(cat)}
                  style={{
                    background: filterCat === cat ? (CAT_COLORS[cat] || "#30363D") + "22" : "transparent",
                    border: `1px solid ${filterCat === cat ? (CAT_COLORS[cat] || "#58A6FF") : "#30363D"}`,
                    borderRadius: 4,
                    padding: "3px 8px",
                    cursor: "pointer",
                    color: filterCat === cat ? (CAT_COLORS[cat] || "#58A6FF") : "#8B949E",
                    fontSize: 10,
                    fontFamily: "inherit",
                    letterSpacing: 0.5,
                    transition: "all 0.15s",
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 10, color: "#8B949E", letterSpacing: 2, marginBottom: 8, marginTop: 10 }}>
              DIFFICULTY
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {DIFFICULTIES.map((d) => (
                <button
                  key={d}
                  onClick={() => setFilterDiff(d)}
                  style={{
                    background: filterDiff === d ? "#21262D" : "transparent",
                    border: `1px solid ${filterDiff === d ? "#58A6FF" : "#30363D"}`,
                    borderRadius: 4,
                    padding: "3px 10px",
                    cursor: "pointer",
                    color: filterDiff === d ? "#58A6FF" : "#8B949E",
                    fontSize: 10,
                    fontFamily: "inherit",
                    transition: "all 0.15s",
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          {/* Query List */}
          <div style={{ flex: 1, overflowY: "auto", padding: "8px 0" }}>
            {filtered.map((q) => (
              <div
                key={q.id}
                onClick={() => setActiveQuery(q)}
                style={{
                  padding: "10px 16px",
                  cursor: "pointer",
                  background: activeQuery?.id === q.id ? "#21262D" : "transparent",
                  borderLeft: `3px solid ${activeQuery?.id === q.id ? CAT_COLORS[q.category] || "#58A6FF" : "transparent"}`,
                  transition: "all 0.15s",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: 10, color: "#8B949E", fontFamily: "monospace" }}>
                    {q.id}
                  </span>
                  <span style={{
                    fontSize: 9,
                    background: DIFF_COLOR[q.difficulty]?.bg,
                    border: `1px solid ${DIFF_COLOR[q.difficulty]?.border}`,
                    color: DIFF_COLOR[q.difficulty]?.text,
                    borderRadius: 3,
                    padding: "1px 5px",
                    letterSpacing: 0.5,
                  }}>
                    {q.difficulty.toUpperCase()}
                  </span>
                </div>
                <div style={{
                  fontSize: 12,
                  color: activeQuery?.id === q.id ? "#F0F6FC" : "#C9D1D9",
                  lineHeight: 1.4,
                  marginBottom: 4,
                }}>
                  {q.title}
                </div>
                <div style={{
                  fontSize: 10,
                  color: CAT_COLORS[q.category] || "#8B949E",
                  letterSpacing: 0.5,
                }}>
                  {q.category}
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <div style={{ padding: 20, fontSize: 12, color: "#8B949E", textAlign: "center" }}>
                No queries match your filter.
              </div>
            )}
          </div>

          {/* Stats */}
          <div style={{
            padding: "12px 16px",
            borderTop: "1px solid #21262D",
            display: "flex",
            justifyContent: "space-between",
          }}>
            {[
              { label: "QUERIES", value: QUERIES.length },
              { label: "CATEGORIES", value: CATEGORIES.length },
              { label: "SHOWING", value: filtered.length },
            ].map((s) => (
              <div key={s.label} style={{ textAlign: "center" }}>
                <div style={{ fontSize: 16, color: "#58A6FF", fontWeight: 700 }}>{s.value}</div>
                <div style={{ fontSize: 9, color: "#8B949E", letterSpacing: 1 }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Main Content */}
        <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column" }}>
          {!activeQuery ? (
            <div style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: 40,
              textAlign: "center",
            }}>
              <div style={{ fontSize: 48, marginBottom: 20 }}>⚡</div>
              <div style={{ fontSize: 20, color: "#F0F6FC", marginBottom: 8, fontWeight: 700 }}>
                SQL Portfolio
              </div>
              <div style={{ fontSize: 13, color: "#8B949E", maxWidth: 400, lineHeight: 1.7, marginBottom: 24 }}>
                10 production-grade SQL queries built from real business problems across revenue analysis, data quality, CRM analytics, and BI reporting.
              </div>
              <div style={{ fontSize: 11, color: "#3FB950", letterSpacing: 1 }}>
                ← Select a query to explore
              </div>
            </div>
          ) : (
            <div style={{ padding: "24px 32px", maxWidth: 900 }}>
              {/* Query Header */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "#8B949E", fontFamily: "monospace" }}>
                    {activeQuery.id}
                  </span>
                  <span style={{
                    fontSize: 10,
                    background: DIFF_COLOR[activeQuery.difficulty]?.bg,
                    border: `1px solid ${DIFF_COLOR[activeQuery.difficulty]?.border}`,
                    color: DIFF_COLOR[activeQuery.difficulty]?.text,
                    borderRadius: 4,
                    padding: "2px 8px",
                    letterSpacing: 1,
                  }}>
                    {activeQuery.difficulty.toUpperCase()}
                  </span>
                  <span style={{
                    fontSize: 10,
                    color: CAT_COLORS[activeQuery.category],
                    letterSpacing: 1,
                  }}>
                    {activeQuery.category.toUpperCase()}
                  </span>
                </div>
                <h1 style={{
                  fontSize: 22,
                  color: "#F0F6FC",
                  margin: "0 0 12px",
                  fontWeight: 700,
                  letterSpacing: -0.5,
                  fontFamily: "inherit",
                }}>
                  {activeQuery.title}
                </h1>

                {/* Business Question */}
                <div style={{
                  background: "#161B22",
                  border: "1px solid #30363D",
                  borderLeft: `3px solid ${CAT_COLORS[activeQuery.category]}`,
                  borderRadius: "0 8px 8px 0",
                  padding: "12px 16px",
                  marginBottom: 12,
                }}>
                  <div style={{ fontSize: 10, color: "#8B949E", letterSpacing: 2, marginBottom: 6 }}>
                    BUSINESS QUESTION
                  </div>
                  <div style={{ fontSize: 13, color: "#C9D1D9", lineHeight: 1.6, fontFamily: "Georgia, serif" }}>
                    {activeQuery.business_question}
                  </div>
                </div>

                {/* Context */}
                <div style={{
                  background: "#0D1117",
                  border: "1px solid #21262D",
                  borderRadius: 8,
                  padding: "10px 14px",
                  marginBottom: 16,
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                }}>
                  <span style={{ fontSize: 13, flexShrink: 0 }}>📌</span>
                  <div style={{ fontSize: 12, color: "#8B949E", lineHeight: 1.6, fontFamily: "Georgia, serif" }}>
                    {activeQuery.context}
                  </div>
                </div>

                {/* Tags */}
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 20 }}>
                  {activeQuery.tags.map((tag) => (
                    <span key={tag} style={{
                      fontSize: 10,
                      background: "#21262D",
                      border: "1px solid #30363D",
                      borderRadius: 4,
                      padding: "3px 10px",
                      color: "#58A6FF",
                      letterSpacing: 0.5,
                    }}>
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              {/* SQL Code Block */}
              <div style={{
                background: "#0D1117",
                border: "1px solid #30363D",
                borderRadius: 10,
                overflow: "hidden",
                marginBottom: 16,
              }}>
                {/* Code Header */}
                <div style={{
                  background: "#161B22",
                  borderBottom: "1px solid #21262D",
                  padding: "10px 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ display: "flex", gap: 5 }}>
                      {["#FF5F57", "#FEBC2E", "#28C840"].map((c, i) => (
                        <div key={i} style={{ width: 10, height: 10, borderRadius: "50%", background: c, opacity: 0.7 }} />
                      ))}
                    </div>
                    <span style={{ fontSize: 11, color: "#8B949E" }}>
                      {activeQuery.id}.sql
                    </span>
                  </div>
                  <button
                    onClick={handleCopy}
                    style={{
                      background: copied ? "#1A2A1A" : "#21262D",
                      border: `1px solid ${copied ? "#3FB950" : "#30363D"}`,
                      borderRadius: 5,
                      padding: "4px 12px",
                      cursor: "pointer",
                      color: copied ? "#3FB950" : "#8B949E",
                      fontSize: 11,
                      fontFamily: "inherit",
                      transition: "all 0.2s",
                    }}
                  >
                    {copied ? "✓ Copied!" : "Copy"}
                  </button>
                </div>

                {/* Code */}
                <div
                  ref={codeRef}
                  style={{
                    padding: "20px 24px",
                    overflowX: "auto",
                    whiteSpace: "pre",
                  }}
                >
                  <SQLHighlight code={activeQuery.sql} />
                </div>
              </div>

              {/* Insight Box */}
              <div style={{
                background: "#161B22",
                border: "1px solid #30363D",
                borderRadius: 10,
                padding: "16px 20px",
                display: "flex",
                gap: 14,
                alignItems: "flex-start",
              }}>
                <div style={{
                  width: 32,
                  height: 32,
                  background: "#21262D",
                  borderRadius: 8,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 16,
                  flexShrink: 0,
                }}>
                  💡
                </div>
                <div>
                  <div style={{ fontSize: 10, color: "#3FB950", letterSpacing: 2, marginBottom: 6 }}>
                    KEY INSIGHT
                  </div>
                  <div style={{ fontSize: 13, color: "#C9D1D9", lineHeight: 1.7, fontFamily: "Georgia, serif" }}>
                    {activeQuery.insight}
                  </div>
                </div>
              </div>

              {/* Navigation */}
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                marginTop: 24,
                paddingTop: 20,
                borderTop: "1px solid #21262D",
              }}>
                {(() => {
                  const idx = QUERIES.findIndex((q) => q.id === activeQuery.id);
                  const prev = QUERIES[idx - 1];
                  const next = QUERIES[idx + 1];
                  return (
                    <>
                      <button
                        onClick={() => prev && setActiveQuery(prev)}
                        disabled={!prev}
                        style={{
                          background: "transparent",
                          border: `1px solid ${prev ? "#30363D" : "#21262D"}`,
                          borderRadius: 6,
                          padding: "8px 16px",
                          cursor: prev ? "pointer" : "default",
                          color: prev ? "#8B949E" : "#30363D",
                          fontSize: 12,
                          fontFamily: "inherit",
                          transition: "all 0.15s",
                        }}
                      >
                        ← {prev ? prev.title : "First Query"}
                      </button>
                      <button
                        onClick={() => next && setActiveQuery(next)}
                        disabled={!next}
                        style={{
                          background: "transparent",
                          border: `1px solid ${next ? "#30363D" : "#21262D"}`,
                          borderRadius: 6,
                          padding: "8px 16px",
                          cursor: next ? "pointer" : "default",
                          color: next ? "#8B949E" : "#30363D",
                          fontSize: 12,
                          fontFamily: "inherit",
                          transition: "all 0.15s",
                        }}
                      >
                        {next ? next.title : "Last Query"} →
                      </button>
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
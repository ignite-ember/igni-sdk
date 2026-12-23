// A small project for the files screen: markdown with links and an anchor, code,
// an image and a PDF drawn by Chromium, and a file too odd to preview.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const README = `# Vendor risk review

The register behind the [access policy](policies/access-control.md) and the
[scoring code](src/score.py). Jump to [the open findings](#open-findings).

| Vendor | Tier | Next review |
|---|---|---|
| Northwind Hosting | 1 | 12 January |
| Contoso Payroll | 2 | 3 March |
| Fabrikam Print | 3 | 20 June |

## How a review runs

1. Collect the evidence the tier asks for.
2. Score each control from 0 to 5.
3. Record what is missing, and who owns it.

\`\`\`python
def tier(score: int) -> int:
    # Tier 1 vendors hold customer data.
    return 1 if score >= 40 else 2
\`\`\`

- [x] Evidence requested
- [ ] Contracts signed

${"More about the method follows in the annex.\n\n".repeat(12)}
## Open findings

Two controls need fresh evidence before the audit.
`;

const SCORE = `"""Scores a vendor's controls."""

from dataclasses import dataclass

WEIGHTS = {"access": 3, "backup": 2, "logging": 1}


@dataclass(frozen=True)
class Control:
    """One control, as the reviewer scored it."""

    name: str
    score: int  # 0 to 5


def total(controls: list[Control]) -> int:
    # A control nobody weighs counts once.
    return sum(WEIGHTS.get(c.name, 1) * c.score for c in controls)


if __name__ == "__main__":
    print(total([Control("access", 4), Control("backup", 5)]))
`;

const CHART = `<body style="margin:0;font-family:system-ui;background:#fff"><h2 style="margin:24px 32px 8px">Open findings by quarter</h2>
<div style="display:flex;gap:28px;align-items:flex-end;height:260px;padding:0 32px 32px">
${[120, 190, 90, 230].map((h, i) => `<div style="width:90px;height:${h}px;background:#ee6138;color:#fff;text-align:center">Q${i + 1}</div>`).join("")}
</div></body>`;

/** Write the project's files; `browser` draws the image and the PDF. */
export async function fill(project, browser) {
  const at = (path) => join(project, path);
  for (const folder of ["policies", "src", "reports"]) mkdirSync(at(folder), { recursive: true });
  writeFileSync(at("README.md"), README);
  writeFileSync(at("policies/access-control.md"), "# Access control\n\n- Quarterly reviews\n- MFA for admins\n\nBack to the [register](../README.md).\n");
  writeFileSync(at("src/score.py"), SCORE);
  writeFileSync(at("src/settings.json"), JSON.stringify({ reviewers: ["A.", "B."], due_days: 30, strict: true }, null, 2));
  writeFileSync(at("reports/evidence.bin"), Buffer.from([0, 1, 2, 253, 254, 255, 0, 0]));
  const page = await browser.newPage({ viewport: { width: 560, height: 340 } });
  await page.setContent(CHART);
  await page.screenshot({ path: at("reports/findings.png") });
  await page.pdf({ path: at("reports/findings.pdf"), printBackground: true, format: "A5", landscape: true });
  await page.close();
}

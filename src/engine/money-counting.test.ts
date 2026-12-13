import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDashboard } from "./counting.js";
import { buildDashboardSource, type SourcePayment } from "./source.js";

const category = { name: "Fictional category", icon: "Tag", color: "#123456", excludeFromTotals: false };
const payment = (id: string, amount: number, date = "2025-10-01"): SourcePayment => ({
  id, externalId: id, date, amount, currency: "EUR", description: "Fictional shop", category: category.name,
});

test("a stored Uncategorised category has one spending row even with unsorted payments", () => {
  const input = {
    today: "2025-11-03",
    categories: [{ ...category, name: "Uncategorised" }],
    transactions: [
      { ...payment("sorted", -10), category: "Uncategorised" },
      { ...payment("unsorted", -5), category: null },
    ],
  };
  const d = buildDashboard(buildDashboardSource(input));
  assert.equal(d.total.expense, 15);
  assert.deepEqual(d.total.categories, [{ name: "Uncategorised", total: 15 }]);
  assert.deepEqual(d.byMonth["2025-10"].categories, d.total.categories);
  assert.equal(d.categories.length, 1);
  assert.deepEqual(d.spend.Uncategorised.months, [15]);
});

test("a zero-cent category net cannot change side with stored row order", () => {
  const rows = [payment("a", 0.1), payment("b", 0.2), payment("c", -0.3)];
  for (const transactions of [rows, [rows[2], rows[1], rows[0]], [rows[0], rows[2], rows[1]]]) {
    const d = buildDashboard(buildDashboardSource({ categories: [category], today: "2025-11-03", transactions }));
    assert.equal(d.categories[0].kind, "spend");
    assert.deepEqual(d.pick, { spend: [category.name], income: [] });
    assert.deepEqual([d.total.expense, d.total.income], [0.3, 0.3]);
  }
});

test("thousands of cent payments conserve totals across order, months and overlapping tags", () => {
  const transactions = Array.from({ length: 3000 }, (_, index) => ({
    ...payment(`fictional-${index}`, [0.1, 0.2, -0.3][index % 3], index < 1500 ? "2024-02-29" : "2025-10-25"),
    tags: [category.name, "Second category", "Second category", "Transfer"],
  }));
  transactions.push({ ...payment("transfer", -100), category: "Transfer", tags: [category.name] });
  for (const rows of [transactions, transactions.slice().reverse()]) {
    const d = buildDashboard(buildDashboardSource({
      today: "2025-11-03", transactions: rows,
      categories: [category, { ...category, name: "Second category" },
        { ...category, name: "Transfer", excludeFromTotals: true }],
    }));
    assert.deepEqual([d.total.expense, d.total.income], [300, 300]);
    assert.equal(d.byMonth["2024-02"].dayExpense[28], 150);
    assert.equal(d.byMonth["2025-10"].dayIncome[24], 150);
    assert.equal(d.byMonth["2024-02"].dayExpenseRunning.at(-1), 150);
    assert.ok(d.total.categories.every((row) => row.total === 300));
    assert.deepEqual(d.pick.spend, [category.name, "Second category", "Transfer"]);
  }
});

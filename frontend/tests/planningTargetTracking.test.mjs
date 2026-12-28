import assert from "node:assert/strict"
import test from "node:test"

import { planningReports } from "../src/departments/planning/reports/planningReportCatalog.js"
import {
	DEFAULT_SNAPSHOT_DAYS,
	MAX_RANGE_DAYS,
	TARGET_TRACKING_DEPARTMENTS,
	achievedPctTone,
	applyDayTargetsToAllDates,
	applySavedTargetsToRows,
	computeTargetTrackingTotals,
	defaultPlannedFilters,
	defaultReportFilters,
	formatAchievedPct,
	formatTargetDate,
	groupPlannedRowsByDate,
	hasStyleBreakdown,
	isDefaultReportRange,
	isPartialDateRange,
	rangeDayCount,
	rowKey,
	rowStylesList,
	sameReportRequest,
	shiftIsoDate,
	validateTargetTrackingFilters,
} from "../src/departments/planning/reports/targetTracking.js"

test("Target Tracking has exact 10 departments (Sewing Line 1..5, no Line 6)", () => {
	assert.equal(TARGET_TRACKING_DEPARTMENTS.length, 10)
	assert.deepEqual(TARGET_TRACKING_DEPARTMENTS, [
		"Auto Cutting",
		"Manual Cutting",
		"Hand Cutting",
		"Finishing",
		"Packing",
		"Sewing Line 1",
		"Sewing Line 2",
		"Sewing Line 3",
		"Sewing Line 4",
		"Sewing Line 5",
	])
})

test("default filters use stored 90-day view for Report and Today for Planned Target, with 30-day custom range cap", () => {
	assert.equal(DEFAULT_SNAPSHOT_DAYS, 90)
	assert.equal(MAX_RANGE_DAYS, 30)

	const rep = defaultReportFilters()
	assert.equal(rep.mode, "date")
	assert.equal(rep.date, "")
	assert.equal(isDefaultReportRange(rep), true)
	assert.equal(validateTargetTrackingFilters(rep, { allowDefault: true }), "")
	assert.equal(isDefaultReportRange({ mode: "range", from_date: "", to_date: "" }), true)
	assert.equal(isDefaultReportRange({ mode: "date", date: "2026-12-26" }), false)
	assert.equal(isPartialDateRange({ mode: "range", from_date: "2026-12-20", to_date: "" }), true)
	assert.equal(isPartialDateRange({ mode: "range", from_date: "", to_date: "2026-12-20" }), true)
	assert.equal(isPartialDateRange({ mode: "range", from_date: "2026-12-20", to_date: "2026-12-26" }), false)
	assert.equal(isPartialDateRange({ mode: "range", from_date: "", to_date: "" }), false)
	assert.equal(sameReportRequest({ mode: "default" }, { mode: "default" }), true)
	assert.equal(sameReportRequest({ mode: "date", date: "2026-12-26" }, { mode: "date", date: "2026-12-25" }), false)
	assert.equal(validateTargetTrackingFilters({ mode: "range", from_date: "2026-12-20", to_date: "" }, { allowDefault: true }), "")

	const planned = defaultPlannedFilters("2026-12-26")
	assert.equal(planned.mode, "date")
	assert.equal(planned.date, "2026-12-26")
	assert.equal(validateTargetTrackingFilters(planned), "")
	assert.equal(shiftIsoDate("2026-03-01", -1), "2026-02-28")
})

test("filter validation enforces single date and at most 30 days for custom date range", () => {
	assert.equal(validateTargetTrackingFilters({ mode: "date", date: "2026-01-22" }), "")
	assert.notEqual(validateTargetTrackingFilters({ mode: "date", date: "" }), "")
	assert.equal(rangeDayCount("2026-01-01", "2026-01-30"), 30)
	assert.equal(
		validateTargetTrackingFilters({ mode: "range", from_date: "2026-01-01", to_date: "2026-01-30" }),
		"",
	)
	assert.match(
		validateTargetTrackingFilters({ mode: "range", from_date: "2026-01-01", to_date: "2026-01-31" }),
		new RegExp(`exceed ${MAX_RANGE_DAYS} days`),
	)
	assert.match(
		validateTargetTrackingFilters({ mode: "range", from_date: "2026-01-15", to_date: "2026-01-10" }),
		/cannot be after/,
	)
})

test("Achieved % color tone matches reference sheet (>= 90% pass, < 90% fail, null blank)", () => {
	assert.equal(achievedPctTone(117.6), "pass")
	assert.equal(achievedPctTone(90.0), "pass")
	assert.equal(achievedPctTone(89.9), "fail")
	assert.equal(achievedPctTone(0), "fail")
	assert.equal(achievedPctTone(null), "")
	assert.equal(formatAchievedPct(93.1), "93.1%")
	assert.equal(formatAchievedPct(null), "")
	assert.equal(formatTargetDate("2026-01-22"), "22-Jan-26")
})

test("row helpers resolve consolidated single-row key, style list, and breakdown availability", () => {
	const row = {
		date: "2026-01-23",
		department: "Finishing",
		style: "Aishwarya, Lucy",
		styles: ["Aishwarya", "Lucy"],
		style_details: [{ style: "Aishwarya", total_qty: 9829, primary_values: ["36"], attributes: ["Colour"], rows: [] }],
	}
	assert.equal(rowKey(row), "2026-01-23|Finishing")
	assert.deepEqual(rowStylesList(row), ["Aishwarya", "Lucy"])
	assert.deepEqual(rowStylesList({ style: "Alpha, Beta" }), ["Alpha", "Beta"])
	assert.equal(hasStyleBreakdown(row), true)
	assert.equal(hasStyleBreakdown({ style_details: [] }), false)
})

test("applySavedTargetsToRows recomputes Diff and Achieved % for whole-department targets", () => {
	const reportRows = [
		{ date: "2026-01-23", department: "Finishing", style: "Aishwarya, Lucy", planned_target: 0, achieved_target: 16913, checking_op: null },
		{ date: "2026-01-23", department: "Sewing Line 1", style: "Roy", planned_target: 1300, achieved_target: 1125, checking_op: 852 },
	]
	const updated = applySavedTargetsToRows(reportRows, [
		{ target_date: "2026-01-23", department: "Finishing", planned_target: 15000 },
	])
	assert.equal(updated[0].planned_target, 15000)
	assert.equal(updated[0].diff, 1913)
	assert.equal(updated[0].achieved_pct, 112.8)
	assert.equal(updated[1].diff, -175)
	assert.equal(updated[1].achieved_pct, 86.5)

	const totals = computeTargetTrackingTotals(updated)
	assert.equal(totals.planned_target, 16300)
	assert.equal(totals.achieved_target, 18038)
	assert.equal(totals.checking_op, 852)
	assert.equal(totals.diff, 1738)
	assert.equal(totals.achieved_pct, 110.7)
})

test("applyDayTargetsToAllDates copies first day whole department targets across the range", () => {
	const rows = [
		{ target_date: "2026-01-22", department: "Auto Cutting", planned_target: 15000 },
		{ target_date: "2026-01-22", department: "Finishing", planned_target: 12000 },
		{ target_date: "2026-01-23", department: "Auto Cutting", planned_target: "" },
		{ target_date: "2026-01-23", department: "Finishing", planned_target: 4000 },
	]
	const copied = applyDayTargetsToAllDates(rows, "2026-01-22")
	assert.equal(copied[2].planned_target, 15000)
	assert.equal(copied[3].planned_target, 12000)
	assert.equal(groupPlannedRowsByDate(copied).length, 2)
})

test("Target Tracking is registered in Planning report catalog with canWrite prop", () => {
	const reports = planningReports({
		production: { target_tracking: { can_read: true, can_write: true } },
	})
	assert.equal(reports.length, 1)
	assert.equal(reports[0].value, "target-tracking")
	assert.equal(reports[0].label, "Target Tracking")
	assert.equal(reports[0].group, "Production / WIP")
	assert.deepEqual(reports[0].props, { canWrite: true })
	assert.ok(reports[0].component)
})

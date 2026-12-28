"""Validate and apply inline weight/quantity adjustments on Complete Transfer Stock Entries."""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import escape_html, flt
from yrp.stock.dimensions import get_dimension_fieldnames

from essdee_yrp.secondary_uom.editor import ungroup_items_from_ui
from essdee_yrp.secondary_uom.rule import get_variant_secondary_uoms, read_secondary_quantities

QTY_PRECISION = 3
QTY_TOLERANCE = 0.0005


def _secondary_map(entries, allowed_uoms) -> dict[str, float]:
	result = {}
	if isinstance(entries, str):
		entries = frappe.parse_json(entries) or []
	for entry in entries or []:
		if not isinstance(entry, dict):
			continue
		uom = (entry.get("uom") or "").strip()
		if not uom or (allowed_uoms and uom not in allowed_uoms):
			continue
		qty = flt(entry.get("qty"), QTY_PRECISION)
		if qty < -QTY_TOLERANCE:
			frappe.throw(_("Actual {0} quantity cannot be negative.").format(uom))
		result[uom] = flt(result.get(uom, 0.0) + max(qty, 0.0), QTY_PRECISION)
	return result


def validate_dc_completion_row_secondary(
	source_row,
	actual_secondary,
	item_variant: str | None = None,
	*,
	source_label: str = "DC",
) -> None:
	"""Ensure Manage Stock secondary UOM is unchanged when primary quantity is edited on Completion."""
	variant = item_variant or (source_row.get("item_variant") if source_row else None)
	if not variant:
		return
	rule = get_variant_secondary_uoms(variant)
	if not rule.has_mandatory:
		return
	allowed = set(rule.mandatory)
	source_sec = _secondary_map(read_secondary_quantities(source_row) if source_row else [], allowed)
	actual_sec = _secondary_map(actual_secondary, allowed)
	second_doc = "Goods Received Note" if source_label == "GRN" else "Delivery Challan"
	for uom in allowed:
		src_u = source_sec.get(uom, 0.0)
		actual_u = actual_sec.get(uom, 0.0)
		if actual_u > src_u + QTY_TOLERANCE:
			frappe.throw(
				_(
					"{0}: Actual {1} ({2:g}) exceeds {3} {1} ({4:g}). "
					"Create a second {5} for the extra {1} instead of editing quantity."
				).format(variant, uom, actual_u, source_label, src_u, second_doc),
				title=_("Second {0} Required").format(second_doc),
			)
		if actual_u < src_u - QTY_TOLERANCE:
			frappe.throw(
				_(
					"{0}: Actual {1} ({2:g}) is below {3} {1} ({4:g}). "
					"Quantity adjustment only applies when secondary UOM quantity is unchanged."
				).format(variant, uom, actual_u, source_label, src_u),
				title=_("Secondary UOM Changed"),
			)


def _source_items_for_completion(doc) -> tuple[dict, str]:
	against = doc.get("against")
	against_id = doc.get("against_id")
	if not against_id:
		return {}, "DC"
	if against == "YRP Delivery Challan":
		dc_doc = frappe.get_doc("YRP Delivery Challan", against_id)
		return {row.name: row for row in (dc_doc.get("items") or [])}, "DC"
	if against == "YRP Goods Received Note":
		grn_doc = frappe.get_doc("YRP Goods Received Note", against_id)
		items = {row.name: row for row in (grn_doc.get("items") or [])}
		for row in grn_doc.get("sd_loose_piece_items") or []:
			items[row.name] = row
		return items, "GRN"
	return {}, "DC"


def apply_completion_weight_edits(doc, item_details) -> bool:
	"""Apply edited primary quantities from the Complete Transfer UI onto a draft Completion Stock Entry.

	Supports both DC Completion and GRN Completion. Only existing rows' ``qty`` may change; rows, items,
	dimensions, and managed secondary UOMs remain locked to the source document. Returns True if any
	row's ``qty`` was modified.
	"""
	if not item_details:
		return False

	dim_fields = list(get_dimension_fieldnames())
	requested_rows = ungroup_items_from_ui(item_details, "YRP Stock Entry", keep_zero=True)
	if not requested_rows:
		return False

	by_key: dict[tuple, list[dict]] = {}
	for req in requested_rows:
		key = (req.get("item"), *(req.get(fn) or "" for fn in dim_fields))
		by_key.setdefault(key, []).append(req)

	source_items, source_label = _source_items_for_completion(doc)

	changed = False
	for row in doc.get("items") or []:
		key = (row.get("item"), *(row.get(fn) or "" for fn in dim_fields))
		candidates = by_key.get(key) or []
		if not candidates:
			continue
		req = candidates.pop(0)
		actual_qty = flt(req.get("qty"), QTY_PRECISION)
		if actual_qty <= QTY_TOLERANCE:
			frappe.throw(
				_("Row {0}: Actual received quantity for {1} must be greater than zero.").format(
					row.idx, row.get("item")
				)
			)

		source_row = source_items.get(row.get("against_id_detail"))
		actual_sec = req.get("secondary_quantities")
		if actual_sec is None and req.get("secondary_uom"):
			actual_sec = [{"uom": req.get("secondary_uom"), "qty": flt(req.get("secondary_qty"))}]
		if actual_sec is not None:
			validate_dc_completion_row_secondary(
				source_row,
				actual_sec,
				item_variant=row.get("item"),
				source_label=source_label,
			)

		if abs(actual_qty - flt(row.get("qty"), QTY_PRECISION)) > QTY_TOLERANCE:
			row.qty = actual_qty
			changed = True

	if changed:
		# Prevent YRPStockEntry.before_validate from wiping against_id_detail / secondary_quantities.
		doc.item_details = None
	return changed


apply_dc_completion_weight_edits = apply_completion_weight_edits


def post_completion_weight_comment(
	source_doctype: str,
	source_name: str,
	completion_name: str,
	adjustments: list[dict],
) -> None:
	"""Record an audit trail comment on the source DC or GRN after a quantity-adjusted Completion."""
	if not source_doctype or not source_name or not adjustments:
		return
	source_doc = frappe.get_doc(source_doctype, source_name)
	qty_heading = "GRN Qty" if source_doctype == "YRP Goods Received Note" else "DC Qty"
	rows_html = "".join(
		f"<tr>"
		f"<td>{escape_html(r['item'])}</td>"
		f"<td>{flt(r['dc_qty'], QTY_PRECISION):g} {escape_html(r.get('uom') or '')}</td>"
		f"<td>{flt(r['actual_qty'], QTY_PRECISION):g} {escape_html(r.get('uom') or '')}</td>"
		f"<td>{flt(r.get('rate'), 4):g}</td>"
		f"<td>{flt(r.get('dc_amount'), 2):g} → {flt(r.get('actual_amount'), 2):g}</td>"
		f"</tr>"
		for r in adjustments
	)
	link = frappe.utils.get_link_to_form("YRP Stock Entry", completion_name)
	source_doc.add_comment(
		"Comment",
		_(
			"<b>Quantity Adjusted</b> on Completion {0}"
			"<table><tr><th>Item</th><th>{1}</th><th>Actual Received</th>"
			"<th>Rate</th><th>Total Value</th></tr>{2}</table>"
		).format(link, qty_heading, rows_html),
	)


def post_dc_weight_comment(dc_name: str, completion_name: str, adjustments: list[dict]) -> None:
	"""Record an audit trail comment on the Delivery Challan after a weight-adjusted DC Completion."""
	post_completion_weight_comment("YRP Delivery Challan", dc_name, completion_name, adjustments)

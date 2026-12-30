# Copyright (c) 2026, Essdee and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document

from essdee_yrp.sewing.config import validate_sewing_input_orders
from essdee_yrp.supplier_preference import validate_supplier_preferences


@frappe.whitelist()
def get_ta_action_options() -> list[str]:
	if not (
		frappe.has_permission("SD YRP MRP Settings", "read")
		or frappe.has_permission("SD YRP Action", "read")
	):
		frappe.throw(_("Not permitted"), frappe.PermissionError)
	return frappe.get_all("SD YRP Action", pluck="name", order_by="name asc", limit_page_length=0)


class SDYRPMRPSettings(Document):
	def validate(self):
		validate_sewing_input_orders(self.sewing_plan_input_orders)
		validate_supplier_preferences(self.get("supplier_preference"))
		self._validate_ta_rescheduled_date_action()

	def _validate_ta_rescheduled_date_action(self):
		action = (self.get("ta_rescheduled_date_action") or "").strip()
		if not action:
			if self.get("ta_rescheduled_date_action"):
				self.ta_rescheduled_date_action = ""
			return
		if not frappe.db.exists("SD YRP Action", action):
			frappe.throw(
				_("Dashboard T&A Resc Date Action {0} does not exist in SD YRP Action.").format(
					frappe.bold(action)
				),
				frappe.ValidationError,
			)
		self.ta_rescheduled_date_action = action


MRPSettings = SDYRPMRPSettings

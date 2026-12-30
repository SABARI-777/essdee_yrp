frappe.ui.form.on("SD YRP MRP Settings", {
	setup(frm) {
		frm.set_query("against", "supplier_preference", () => ({
			filters: {
				istable: 0,
				issingle: 0,
			},
		}));
	},

	refresh(frm) {
		frappe.call({
			method: "essdee_yrp.essdee_yrp.doctype.sd_yrp_mrp_settings.sd_yrp_mrp_settings.get_ta_action_options",
			callback(r) {
				const actions = Array.isArray(r.message) ? [...r.message] : [];
				const current = (frm.doc.ta_rescheduled_date_action || "").trim();
				if (current && !actions.includes(current)) {
					actions.push(current);
				}
				frm.set_df_property("ta_rescheduled_date_action", "options", ["", ...actions]);
				frm.refresh_field("ta_rescheduled_date_action");
			},
		});
	},
});

frappe.ui.form.on("SD YRP Supplier Preference", {
	against(frm, cdt, cdn) {
		frappe.model.set_value(cdt, cdn, "against_id", "");
	},

	select_against_ids(frm, cdt, cdn) {
		const row = locals[cdt]?.[cdn];
		if (!row) return;
		if (!row.against) {
			frappe.msgprint(__("Select Against DocType first."));
			return;
		}
		const current = (row.against_id || "")
			.split(",")
			.map((value) => value.trim())
			.filter(Boolean);

		const dialog = new frappe.ui.Dialog({
			title: __("Select {0}", [row.against]),
			fields: [
				{
					fieldname: "selected_ids",
					fieldtype: "MultiSelectPills",
					label: __(row.against),
					reqd: 1,
					default: current,
					get_data(txt) {
						return frappe.db.get_link_options(row.against, txt);
					},
				},
			],
			primary_action_label: __("Apply"),
			primary_action(values) {
				const selected = (values.selected_ids || [])
					.map((value) => String(value).trim())
					.filter(Boolean);
				const unique = [...new Set(selected)];
				frappe.model.set_value(cdt, cdn, "against_id", unique.join(", "));
				dialog.hide();
			},
		});
		dialog.show();
	},
});

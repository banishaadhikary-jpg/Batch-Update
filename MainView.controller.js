sap.ui.define([
    'jquery.sap.global',
	"sap/dm/dme/podfoundation/controller/PluginViewController",
	"sap/ui/model/json/JSONModel",
	"sap/dm/dme/model/AjaxUtil",
	"sap/m/MessageToast",
	"sap/m/MessageBox"
], function (jQuery, PluginViewController, JSONModel, AjaxUtil, MessageToast, MessageBox) {
	"use strict";

	return PluginViewController.extend("sb.custom.plugins.batcupdate.controller.MainView", {
		onInit: function () {
			PluginViewController.prototype.onInit.apply(this, arguments);

			var oBatchModel = new JSONModel({
				batchManagedItems: [],
				itemCountText: ""
			});
			this.getView().setModel(oBatchModel, "batchModel");
		},

		onAfterRendering: function () {
			this.getView().byId("backButton").setVisible(this.getConfiguration().backButtonVisible);
			this.getView().byId("closeButton").setVisible(this.getConfiguration().closeButtonVisible);
			this.getView().byId("headerTitle").setText(this.getConfiguration().title);

			this._loadBatchManagedMaterials();
		},

		onBeforeRenderingPlugin: function () {
			// intentionally left empty
		},

		onRefresh: function () {
			this._loadBatchManagedMaterials();
		},

		onBatchNumberChange: function (oEvent) {
			var oInput = oEvent.getSource();
			var sValue = oEvent.getParameter("value").trim();
			var oContext = oInput.getBindingContext("batchModel");
			if (sValue) {
				oInput.setValueState("None");
			}
			oContext.getModel().setProperty(oContext.getPath() + "/enteredBatchNumber", sValue);
		},

		onSaveBatch: function () {
			var oBatchModel = this.getView().getModel("batchModel");
			var aItems = oBatchModel.getProperty("/batchManagedItems");

			// Validate - all batch managed items must have a batch number
			var bValid = true;
			aItems.forEach(function (oItem, iIndex) {
				if (!oItem.enteredBatchNumber || oItem.enteredBatchNumber.trim() === "") {
					oBatchModel.setProperty("/batchManagedItems/" + iIndex + "/batchNumberValueState", "Error");
					bValid = false;
				}
			});

			if (!bValid) {
				MessageBox.error(this.getView().getModel("i18n").getResourceBundle().getText("batchManaged.batch.required.all"));
				return;
			}

			var sPlant       = this._getPlant();
			var sOrderNumber = this._getOrderNumber();
			var sMaterial    = this._getMaterial();
			var sBase        = this._getBaseUrl();

			// BOM key: orderNumber-material-1-1  e.g. 1990664-1864101-1-1
			var sBom    = sOrderNumber + "-" + sMaterial + "-1-1";
			var sBomUrl = sBase + "/bom/v1/boms"
				+ "?bom="                   + encodeURIComponent(sBom)
				+ "&plant="                 + encodeURIComponent(sPlant)
				+ "&type=SHOP_ORDER"
				+ "&readReservationsAndBatch=true";

			jQuery.sap.log.info("BOM GET URL: " + sBomUrl);

			var that = this;
			this.getView().byId("batchManagedTable").setBusy(true);

			// Step 1: GET full BOM using AjaxUtil
			AjaxUtil.get(sBomUrl, null,
				function (aBomData) {
					that._patchBomWithBatchNumbers(sBase, sBom, sPlant, aBomData, aItems);
				},
				function (oError, oHttpErrorMessage) {
					that.getView().byId("batchManagedTable").setBusy(false);
					var err = oError ? oError : oHttpErrorMessage;
					MessageBox.error("Failed to load BOM: " + (typeof err === "string" ? err : JSON.stringify(err)));
				}
			);
		},

		_patchBomWithBatchNumbers: function (sBase, sBom, sPlant, aBomData, aItems) {
			var that = this;

			if (!Array.isArray(aBomData) || aBomData.length === 0) {
				this.getView().byId("batchManagedTable").setBusy(false);
				MessageBox.error("BOM not found: " + sBom);
				return;
			}

			var oBomData = aBomData[0]; // BOM API returns an array

			// Update batchNumber only for matching components by material and sequence
			aItems.forEach(function (oItem) {
				if (!Array.isArray(oBomData.components)) { return; }
				for (var i = 0; i < oBomData.components.length; i++) {
					var oComp = oBomData.components[i];
					if (oComp.material && oComp.material.material === oItem.material
						&& String(oComp.sequence) === String(oItem.sequence)) {
						oComp.batchNumber = oItem.enteredBatchNumber;
						break;
					}
				}
			});

			// Step 2: PATCH using ajaxPatchRequest from PluginViewController base class
			var sPatchUrl = sBase + "/bom/v1/boms"
				+ "?bom="   + encodeURIComponent(sBom)
				+ "&plant=" + encodeURIComponent(sPlant)
				+ "&type=SHOP_ORDER";

			jQuery.sap.log.info("BOM PATCH URL: " + sPatchUrl);

			this.ajaxPatchRequest(sPatchUrl, [oBomData],
				function () {
					that.getView().byId("batchManagedTable").setBusy(false);
					MessageToast.show(that.getView().getModel("i18n").getResourceBundle().getText("batchManaged.save.success"));
					that._loadBatchManagedMaterials();
				},
				function (oError, oHttpErrorMessage) {
					that.getView().byId("batchManagedTable").setBusy(false);
					var err = oError ? oError : oHttpErrorMessage;
					MessageBox.error("Failed to update BOM: " + (typeof err === "string" ? err : JSON.stringify(err)));
				}
			);
		},

		_loadBatchManagedMaterials: function () {
			var oView = this.getView();
			var oStatusBox = oView.byId("statusBox");
			var oBusyIndicator = oView.byId("busyIndicator");
			var oStatusText = oView.byId("statusText");
			var oTable = oView.byId("batchManagedTable");

			oStatusBox.setVisible(true);
			oBusyIndicator.setVisible(true);
			oStatusText.setText("");
			oTable.setVisible(false);

			var oPodSelectionModel = this.getPodController().getPodSelectionModel();
			var oParameters = {};

			try {
				var aSelections = oPodSelectionModel.getSelections();
				if (aSelections && aSelections.length > 0) {
					var oSel = aSelections[0];
					oParameters.batchId  = oSel.sfc || "";
					oParameters.shopOrder = (oSel.shopOrder && oSel.shopOrder.shopOrder) ? oSel.shopOrder.shopOrder : "";
				}

				var aRoutingSteps = oPodSelectionModel.getSelectedRoutingSteps();
				if (aRoutingSteps && aRoutingSteps.length > 0) {
					var oStep = aRoutingSteps[0];
					oParameters.operationActivity = oStep.operation || "";
					oParameters.stepId = oStep.stepId || "";
				}
			} catch (e) {
				jQuery.sap.log.warning("Error reading POD selection model: " + e.message);
			}

			var sAssemblyUrl = this.getPodController().getAssemblyDataSourceUri();
			var sUrl = sAssemblyUrl + "order/goodsIssue/summary";
			var that = this;

			AjaxUtil.get(sUrl, oParameters,
				function (oResponseData) {
					that._processSummaryResponse(oResponseData);
					oStatusBox.setVisible(false);
					oTable.setVisible(true);
				},
				function (oError, oHttpErrorMessage) {
					oBusyIndicator.setVisible(false);
					var err = oError ? oError : oHttpErrorMessage;
					oStatusText.setText(typeof err === "string" ? err :
						oView.getModel("i18n").getResourceBundle().getText("batchManaged.error.load"));
					oTable.setVisible(false);
					jQuery.sap.log.error("Failed to load GI Summary: " + JSON.stringify(err));
				}
			);
		},

		_processSummaryResponse: function (oData) {
			var aLineItems = (oData && oData.lineItems) ? oData.lineItems : [];
			var that = this;

			var aBatchManaged = aLineItems
				.filter(function (oItem) {
					return oItem.batchManaged && oItem.batchManaged !== "NONE";
				})
				.map(function (oItem, iIndex) {
					var sPlannedBatch = oItem.plannedBatchNumber || null;
					var sBomRef = oItem.bomComponentRef ? that._extractBomRef(oItem.bomComponentRef) : "";
					var sSequence = oItem.bomComponentRef ? oItem.bomComponentRef.split(",").pop() : (iIndex + 1);
					return {
						sequence: sSequence,
						material: oItem.materialId ? oItem.materialId.material : "",
						description: oItem.description || "",
						batchManaged: oItem.batchManaged || "",
						plannedBatchNumber: sPlannedBatch,
						enteredBatchNumber: sPlannedBatch || "",
						batchNumberValueState: "None",
						bomRef: sBomRef,
						targetQty: oItem.targetQuantity ? oItem.targetQuantity.value : 0,
						consumedQty: oItem.consumedQuantity ? oItem.consumedQuantity.value : 0,
						uom: oItem.targetQuantity && oItem.targetQuantity.unitOfMeasure
							? oItem.targetQuantity.unitOfMeasure.uom : ""
					};
				});

			var oBatchModel = this.getView().getModel("batchModel");
			oBatchModel.setProperty("/batchManagedItems", aBatchManaged);
			oBatchModel.setProperty("/itemCountText", aBatchManaged.length + " Items");
		},

		_extractBomRef: function (sBomComponentRef) {
			// BOMComponentBO:BOMBO:1018,1990664-1864101-1-1,H,A,ItemBO:...
			try {
				var sParts = sBomComponentRef.split("BOMBO:")[1];
				var aSegments = sParts.split(",");
				return aSegments[1]; // e.g. 1990664-1864101-1-1
			} catch (e) {
				return "";
			}
		},

		// ── POD context helpers ──

		_getBaseUrl: function () {
			try {
				if (typeof this.getPublicApiRestDataSourceUri === "function") {
					return this.getPublicApiRestDataSourceUri() || "";
				}
			} catch (e) { /* ignore */ }
			return "";
		},

		_getPlant: function () {
			try {
				return this.getPodController().getUserPlant();
			} catch (e) { /* ignore */ }
			return "";
		},

		_getSelection: function () {
			try {
				var aSel = this.getPodController().getPodSelectionModel().getSelections();
				if (aSel && aSel.length > 0) { return aSel[0]; }
			} catch (e) { /* ignore */ }
			return null;
		},

		_getMaterial: function () {
			var oSel = this._getSelection();
			return (oSel && oSel.sfcData && oSel.sfcData.material) ? oSel.sfcData.material : "";
		},

		_getOrderNumber: function () {
			var oSel = this._getSelection();
			return (oSel && oSel.shopOrder && oSel.shopOrder.shopOrder) ? oSel.shopOrder.shopOrder : "";
		},

		isSubscribingToNotifications: function () {
			return true;
		},

		getCustomNotificationEvents: function (sTopic) {
			// intentionally empty
		},

		getNotificationMessageHandler: function (sTopic) {
			return null;
		},

		onExit: function () {
			PluginViewController.prototype.onExit.apply(this, arguments);
		}
	});
});

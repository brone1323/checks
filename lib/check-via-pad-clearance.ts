import { getPrimaryId, getReadableNameForElement } from "@tscircuit/circuit-json-util"
import type {
  AnyCircuitElement,
  PcbVia,
  PcbViaClearanceError,
} from "circuit-json"
import {
  type ConnectivityMap,
  getFullConnectivityMapFromCircuitJson,
} from "circuit-json-to-connectivity-map"
import { jlcMinTolerances } from "@tscircuit/jlcpcb-manufacturing-specs"
import { EPSILON, getBoardDrcValue, getPcbBoard } from "lib/drc-defaults"
import {
  type PadElement,
  formatMm,
  getPadCenter,
  getPadToPadGap,
  getPads,
} from "./check-pad-clearance/common"

/**
 * Synthesise a circle PcbSmtPad from a PcbVia so we can reuse getPadToPadGap.
 * The via's copper ring is represented as a circle with radius = outer_diameter/2.
 */
function viaAsPad(via: PcbVia): PadElement {
  return {
    type: "pcb_smtpad",
    pcb_smtpad_id: via.pcb_via_id,
    shape: "circle",
    radius: via.outer_diameter / 2,
    x: via.x,
    y: via.y,
    layer: via.layers[0] ?? "F.Cu",
    port_hints: [],
    pcb_component_id: "",
    pcb_port_id: "",
  } as unknown as PadElement
}

/**
 * Check that vias maintain adequate clearance to all nearby pads (SMT and
 * plated-hole) that are on a different net.  Same-net pairs (e.g. a via
 * landing on its own footprint pad) are skipped.
 *
 * Closes https://github.com/tscircuit/checks/issues/44
 */
export function checkViaPadClearance(
  circuitJson: AnyCircuitElement[],
  {
    connMap,
    minClearance,
  }: { connMap?: ConnectivityMap; minClearance?: number } = {},
): PcbViaClearanceError[] {
  const vias = circuitJson.filter((el) => el.type === "pcb_via") as PcbVia[]
  const pads = getPads(circuitJson)

  if (vias.length === 0 || pads.length === 0) return []

  const board = getPcbBoard(circuitJson)
  minClearance ??=
    getBoardDrcValue(board, "min_pad_edge_to_pad_edge_clearance") ??
    jlcMinTolerances.min_pad_edge_to_pad_edge_clearance

  connMap ??= getFullConnectivityMapFromCircuitJson(circuitJson)

  const errors: PcbViaClearanceError[] = []
  const reported = new Set<string>()

  for (const via of vias) {
    const viaPad = viaAsPad(via)

    for (const pad of pads) {
      const padId = getPrimaryId(pad)

      // Skip same-net pairs (e.g. via landing on its own pad)
      if (connMap.areIdsConnected(via.pcb_via_id, padId)) continue

      // Skip if they share no copper layer
      const padLayer =
        pad.type === "pcb_smtpad" ? [pad.layer] : (pad as any).layers ?? []
      const sharesLayer = via.layers.some((l: string) => padLayer.includes(l))
      if (!sharesLayer) continue

      const gap = getPadToPadGap(viaPad, pad)
      if (gap + EPSILON >= minClearance!) continue

      const pairId = [via.pcb_via_id, padId].sort().join("_")
      if (reported.has(pairId)) continue
      reported.add(pairId)

      const viaCenter = { x: via.x, y: via.y }
      const padCenter = getPadCenter(pad)

      errors.push({
        type: "pcb_via_clearance_error",
        pcb_error_id: `via_pad_clearance_${pairId}`,
        error_type: "pcb_via_clearance_error",
        message: `Via ${getReadableNameForElement(
          circuitJson,
          via.pcb_via_id,
        )} is too close to pad ${getReadableNameForElement(
          circuitJson,
          padId,
        )} (clearance: ${formatMm(gap)}, minimum: ${formatMm(minClearance!)})`,
        pcb_via_ids: [via.pcb_via_id, padId],
        minimum_clearance: minClearance,
        actual_clearance: gap,
        pcb_center: {
          x: (viaCenter.x + padCenter.x) / 2,
          y: (viaCenter.y + padCenter.y) / 2,
        },
      })
    }
  }

  return errors
}

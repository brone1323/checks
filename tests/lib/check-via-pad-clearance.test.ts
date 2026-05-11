import { describe, expect, test } from "bun:test"
import type { AnyCircuitElement } from "circuit-json"
import { checkViaPadClearance } from "lib/check-via-pad-clearance"

// Helper: a via centered at (x, y) with outer_diameter 0.6mm
function makeVia(
  id: string,
  traceId: string,
  x: number,
  y: number,
  layers = ["top", "bottom"],
) {
  return {
    type: "pcb_via" as const,
    pcb_via_id: id,
    pcb_trace_id: traceId,
    x,
    y,
    hole_diameter: 0.3,
    outer_diameter: 0.6,
    layers,
  }
}

// Helper: a rect SMT pad at (x, y) sized 0.5 × 0.5mm
function makeRectPad(id: string, traceId: string, x: number, y: number) {
  return {
    type: "pcb_smtpad" as const,
    pcb_smtpad_id: id,
    pcb_component_id: "comp1",
    pcb_port_id: "port1",
    pcb_trace_id: traceId,
    shape: "rect" as const,
    width: 0.5,
    height: 0.5,
    x,
    y,
    layer: "top",
    port_hints: [],
  }
}

// Helper: a circular SMT pad at (x, y) with radius 0.2mm
function makeCirclePad(id: string, traceId: string, x: number, y: number) {
  return {
    type: "pcb_smtpad" as const,
    pcb_smtpad_id: id,
    pcb_component_id: "comp1",
    pcb_port_id: "port2",
    pcb_trace_id: traceId,
    shape: "circle" as const,
    radius: 0.2,
    x,
    y,
    layer: "top",
    port_hints: [],
  }
}

describe("checkViaPadClearance", () => {
  test("reports error when via is too close to a rect SMT pad on a different net", () => {
    // Via at (0,0) outer_diameter=0.6 → right edge at x=0.3
    // Rect pad at (0.7, 0) width=0.5 → left edge at x=0.45
    // Edge-to-edge gap = 0.45 - 0.3 = 0.15? No, let's use x=0.55: left edge at 0.30, gap=0 → too much
    // Via right edge at 0.3, pad left edge at 0.3 + 0.05 = 0.35 → pad center at 0.35+0.25=0.60
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      { type: "pcb_trace", pcb_trace_id: "trace2", route: [] } as any,
      makeVia("via1", "trace1", 0, 0) as any,
      makeRectPad("pad1", "trace2", 0.6, 0) as any,
    ]

    const errors = checkViaPadClearance(circuitJson)

    expect(errors).toHaveLength(1)
    expect(errors[0].type).toBe("pcb_via_clearance_error")
    expect(errors[0].actual_clearance).toBeLessThan(0.1)
    expect(errors[0].minimum_clearance).toBe(0.1)
    expect(errors[0].message).toContain("too close")
  })

  test("no error when via is far enough from a rect pad", () => {
    // Via edge at x=0.3, pad edge at x=0.65 → gap = 0.35mm > 0.1mm
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      { type: "pcb_trace", pcb_trace_id: "trace2", route: [] } as any,
      makeVia("via1", "trace1", 0, 0) as any,
      makeRectPad("pad1", "trace2", 1.5, 0) as any,
    ]

    const errors = checkViaPadClearance(circuitJson)
    expect(errors).toHaveLength(0)
  })

  test("no error when via and pad are on the same net", () => {
    // Same trace ID → same net → should be skipped
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      makeVia("via1", "trace1", 0, 0) as any,
      makeRectPad("pad1", "trace1", 0.65, 0) as any,
    ]

    const errors = checkViaPadClearance(circuitJson)
    expect(errors).toHaveLength(0)
  })

  test("reports error when via is too close to a circular pad on a different net", () => {
    // Via radius 0.3, circle-pad radius 0.2, centers 0.4mm apart → gap = 0.4 - 0.3 - 0.2 = -0.1mm
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      { type: "pcb_trace", pcb_trace_id: "trace2", route: [] } as any,
      makeVia("via1", "trace1", 0, 0) as any,
      makeCirclePad("pad1", "trace2", 0.4, 0) as any,
    ]

    const errors = checkViaPadClearance(circuitJson)
    expect(errors).toHaveLength(1)
    expect(errors[0].actual_clearance).toBeLessThan(0.1)
  })

  test("no error when via and pad are on different copper layers", () => {
    // Via on [top, bottom], pad on bottom — same layer, so clearance applies.
    // Via on [inner1], pad on top — different layers, should skip.
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      { type: "pcb_trace", pcb_trace_id: "trace2", route: [] } as any,
      makeVia("via1", "trace1", 0, 0, ["inner1", "inner2"]) as any,
      makeRectPad("pad1", "trace2", 0.65, 0) as any, // pad is on "top" by default
    ]

    const errors = checkViaPadClearance(circuitJson)
    expect(errors).toHaveLength(0)
  })

  test("respects custom minClearance override", () => {
    // With 0.5mm custom minimum, this gap (≈0.35mm) should trigger an error
    const circuitJson: AnyCircuitElement[] = [
      { type: "pcb_trace", pcb_trace_id: "trace1", route: [] } as any,
      { type: "pcb_trace", pcb_trace_id: "trace2", route: [] } as any,
      makeVia("via1", "trace1", 0, 0) as any,
      makeRectPad("pad1", "trace2", 1.0, 0) as any,
    ]

    const errorsDefault = checkViaPadClearance(circuitJson)
    expect(errorsDefault).toHaveLength(0)

    const errorsStrict = checkViaPadClearance(circuitJson, {
      minClearance: 0.5,
    })
    expect(errorsStrict).toHaveLength(1)
    expect(errorsStrict[0].minimum_clearance).toBe(0.5)
  })
})

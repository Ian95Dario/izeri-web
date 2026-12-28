// Self-contained BPMN 2.0 Process Modeler with P2P sync, XML (.bpmn), SVG, PNG & PDF export.
(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const DEFAULT_SIZES = {
    startEvent: { w: 46, h: 46, label: "Inicio" },
    intermediateEvent: { w: 46, h: 46, label: "Evento" },
    endEvent: { w: 46, h: 46, label: "Fin" },
    task: { w: 152, h: 68, label: "Nueva tarea" },
    subprocess: { w: 156, h: 72, label: "Subproceso" },
    xorGateway: { w: 56, h: 56, label: "¿Decisión?" },
    andGateway: { w: 56, h: 56, label: "Paralelo" },
    lane: { w: 760, h: 170, label: "Área / Rol" },
    annotation: { w: 170, h: 64, label: "Nota del proceso" },
  };

  const TEMPLATES = {
    approval: {
      title: "Proceso de aprobación",
      nodes: [
        { id: "n1", type: "startEvent", label: "Solicitud recibida", x: 70, y: 190, w: 46, h: 46, role: "Solicitante", duration: "", notes: "" },
        { id: "n2", type: "task", label: "Revisar información", x: 185, y: 179, w: 152, h: 68, role: "Analista", duration: "15 min", notes: "Verificar documentos completos" },
        { id: "n3", type: "xorGateway", label: "¿Aprobada?", x: 405, y: 185, w: 56, h: 56, role: "Líder", duration: "", notes: "" },
        { id: "n4", type: "task", label: "Ejecutar entrega", x: 540, y: 95, w: 152, h: 68, role: "Operaciones", duration: "30 min", notes: "" },
        { id: "n5", type: "task", label: "Notificar ajustes", x: 540, y: 265, w: 152, h: 68, role: "Analista", duration: "5 min", notes: "" },
        { id: "n6", type: "endEvent", label: "Proceso cerrado", x: 770, y: 190, w: 46, h: 46, role: "", duration: "", notes: "" },
      ],
      edges: [
        { id: "e1", type: "sequenceFlow", source: "n1", target: "n2", label: "", notes: "" },
        { id: "e2", type: "sequenceFlow", source: "n2", target: "n3", label: "", notes: "" },
        { id: "e3", type: "sequenceFlow", source: "n3", target: "n4", label: "Sí", notes: "" },
        { id: "e4", type: "sequenceFlow", source: "n3", target: "n5", label: "No", notes: "" },
        { id: "e5", type: "sequenceFlow", source: "n4", target: "n6", label: "", notes: "" },
        { id: "e6", type: "sequenceFlow", source: "n5", target: "n6", label: "", notes: "" },
      ],
    },
    support: {
      title: "Atención con carriles",
      nodes: [
        { id: "l1", type: "lane", label: "Cliente", x: 40, y: 40, w: 800, h: 150, role: "Cliente", duration: "", notes: "" },
        { id: "l2", type: "lane", label: "Mesa de Soporte", x: 40, y: 195, w: 800, h: 165, role: "Soporte N1", duration: "", notes: "" },
        { id: "l3", type: "lane", label: "Ingeniería", x: 40, y: 365, w: 800, h: 155, role: "Soporte N2", duration: "", notes: "" },
        { id: "n1", type: "startEvent", label: "Reporta falla", x: 105, y: 92, w: 46, h: 46, role: "Cliente", duration: "", notes: "" },
        { id: "n2", type: "task", label: "Registrar ticket", x: 215, y: 244, w: 152, h: 68, role: "Soporte N1", duration: "5 min", notes: "" },
        { id: "n3", type: "xorGateway", label: "¿Escalar?", x: 430, y: 250, w: 56, h: 56, role: "Soporte N1", duration: "", notes: "" },
        { id: "n4", type: "task", label: "Diagnosticar y corregir", x: 480, y: 408, w: 160, h: 68, role: "Ingeniería", duration: "45 min", notes: "" },
        { id: "n5", type: "task", label: "Confirmar solución", x: 645, y: 81, w: 152, h: 68, role: "Cliente", duration: "5 min", notes: "" },
        { id: "n6", type: "endEvent", label: "Caso resuelto", x: 760, y: 255, w: 46, h: 46, role: "", duration: "", notes: "" },
      ],
      edges: [
        { id: "e1", type: "messageFlow", source: "n1", target: "n2", label: "Ticket", notes: "" },
        { id: "e2", type: "sequenceFlow", source: "n2", target: "n3", label: "", notes: "" },
        { id: "e3", type: "sequenceFlow", source: "n3", target: "n4", label: "Sí", notes: "" },
        { id: "e4", type: "sequenceFlow", source: "n3", target: "n6", label: "No", notes: "" },
        { id: "e5", type: "sequenceFlow", source: "n4", target: "n6", label: "", notes: "" },
        { id: "e6", type: "messageFlow", source: "n6", target: "n5", label: "Aviso", notes: "" },
      ],
    },
    parallel: {
      title: "Flujo paralelo de alta",
      nodes: [
        { id: "n1", type: "startEvent", label: "Nuevo ingreso", x: 65, y: 195, w: 46, h: 46, role: "RH", duration: "", notes: "" },
        { id: "n2", type: "andGateway", label: "En paralelo", x: 175, y: 190, w: 56, h: 56, role: "", duration: "", notes: "" },
        { id: "n3", type: "task", label: "Crear cuentas TI", x: 300, y: 95, w: 152, h: 68, role: "Sistemas", duration: "20 min", notes: "" },
        { id: "n4", type: "subprocess", label: "Inducción y firma", x: 300, y: 270, w: 156, h: 72, role: "RH", duration: "30 min", notes: "" },
        { id: "n5", type: "andGateway", label: "Sincronizar", x: 525, y: 190, w: 56, h: 56, role: "", duration: "", notes: "" },
        { id: "n6", type: "endEvent", label: "Listo para operar", x: 650, y: 195, w: 46, h: 46, role: "", duration: "", notes: "" },
      ],
      edges: [
        { id: "e1", type: "sequenceFlow", source: "n1", target: "n2", label: "", notes: "" },
        { id: "e2", type: "sequenceFlow", source: "n2", target: "n3", label: "", notes: "" },
        { id: "e3", type: "sequenceFlow", source: "n2", target: "n4", label: "", notes: "" },
        { id: "e4", type: "sequenceFlow", source: "n3", target: "n5", label: "", notes: "" },
        { id: "e5", type: "sequenceFlow", source: "n4", target: "n5", label: "", notes: "" },
        { id: "e6", type: "sequenceFlow", source: "n5", target: "n6", label: "", notes: "" },
      ],
    },
  };

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 9999).toString(36)}`;
  }

  function escXml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
    return el;
  }

  function wrapLines(text, maxChars) {
    const raw = String(text || "").trim();
    if (!raw) return [""];
    const words = raw.split(/\s+/);
    const lines = [];
    let cur = "";
    for (const w of words) {
      if (!cur) { cur = w; continue; }
      if ((cur + " " + w).length <= maxChars) cur += " " + w;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, 3);
  }

  function portPoints(n) {
    return {
      top: { x: n.x + n.w / 2, y: n.y },
      right: { x: n.x + n.w, y: n.y + n.h / 2 },
      bottom: { x: n.x + n.w / 2, y: n.y + n.h },
      left: { x: n.x, y: n.y + n.h / 2 },
    };
  }

  function routeEdge(src, dst) {
    const sc = { x: src.x + src.w / 2, y: src.y + src.h / 2 };
    const dc = { x: dst.x + dst.w / 2, y: dst.y + dst.h / 2 };
    const dx = dc.x - sc.x;
    const dy = dc.y - sc.y;
    const sp = portPoints(src);
    const dp = portPoints(dst);
    let p1, p2, horiz = Math.abs(dx) >= Math.abs(dy);
    if (horiz) {
      p1 = dx >= 0 ? sp.right : sp.left;
      p2 = dx >= 0 ? dp.left : dp.right;
    } else {
      p1 = dy >= 0 ? sp.bottom : sp.top;
      p2 = dy >= 0 ? dp.top : dp.bottom;
    }
    const pts = [p1];
    if (horiz) {
      if (Math.abs(p1.y - p2.y) > 4) {
        const mx = (p1.x + p2.x) / 2;
        pts.push({ x: mx, y: p1.y }, { x: mx, y: p2.y });
      }
    } else {
      if (Math.abs(p1.x - p2.x) > 4) {
        const my = (p1.y + p2.y) / 2;
        pts.push({ x: p1.x, y: my }, { x: p2.x, y: my });
      }
    }
    pts.push(p2);
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${Math.round(p.x)} ${Math.round(p.y)}`).join(" ");
    const midIdx = Math.floor(pts.length / 2);
    const a = pts[midIdx - 1] || p1;
    const b = pts[midIdx] || p2;
    return { d, pts, lx: (a.x + b.x) / 2, ly: (a.y + b.y) / 2 - 8 };
  }

  function sanitizeModel(raw) {
    const obj = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
    const title = String(obj.title || "Proceso principal").slice(0, 90);
    const nodes = [];
    const nodeIds = new Set();
    for (const rn of (Array.isArray(obj.nodes) ? obj.nodes : [])) {
      const type = DEFAULT_SIZES[rn?.type] ? rn.type : "task";
      const def = DEFAULT_SIZES[type];
      const id = String(rn?.id || uid("n"));
      if (nodeIds.has(id)) continue;
      nodeIds.add(id);
      nodes.push({
        id,
        type,
        label: String(rn?.label ?? def.label).slice(0, 120),
        x: Number.isFinite(Number(rn?.x)) ? Number(rn.x) : 80,
        y: Number.isFinite(Number(rn?.y)) ? Number(rn.y) : 80,
        w: Math.max(36, Math.min(2400, Number(rn?.w) || def.w)),
        h: Math.max(36, Math.min(1200, Number(rn?.h) || def.h)),
        role: String(rn?.role || "").slice(0, 80),
        duration: String(rn?.duration || "").slice(0, 30),
        notes: String(rn?.notes || "").slice(0, 400),
      });
    }
    const edges = [];
    for (const re of (Array.isArray(obj.edges) ? obj.edges : [])) {
      if (!nodeIds.has(re?.source) || !nodeIds.has(re?.target) || re.source === re.target) continue;
      edges.push({
        id: String(re?.id || uid("e")),
        type: re?.type === "messageFlow" ? "messageFlow" : "sequenceFlow",
        source: String(re.source),
        target: String(re.target),
        label: String(re?.label || "").slice(0, 80),
        notes: String(re?.notes || "").slice(0, 400),
      });
    }
    return { title, nodes, edges };
  }

  function buildBpmnXml(model) {
    const procId = "Process_1";
    const lanes = model.nodes.filter((n) => n.type === "lane");
    const nonLanes = model.nodes.filter((n) => n.type !== "lane");
    const seqFlows = model.edges.filter((e) => e.type !== "messageFlow");
    const msgFlows = model.edges.filter((e) => e.type === "messageFlow");
    const tagFor = (t) => ({
      startEvent: "startEvent",
      intermediateEvent: "intermediateCatchEvent",
      endEvent: "endEvent",
      task: "task",
      subprocess: "subProcess",
      xorGateway: "exclusiveGateway",
      andGateway: "parallelGateway",
      annotation: "textAnnotation",
    }[t] || "task");

    const lines = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
      `  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"`,
      `  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"`,
      `  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"`,
      `  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"`,
      `  id="Definitions_Izeri" targetNamespace="https://izeri.local/bpmn">`,
    ];
    if (msgFlows.length > 0) {
      lines.push(`  <bpmn:collaboration id="Collab_1">`);
      lines.push(`    <bpmn:participant id="Participant_1" name="${escXml(model.title)}" processRef="${procId}" />`);
      for (const e of msgFlows) {
        lines.push(`    <bpmn:messageFlow id="${escXml(e.id)}" name="${escXml(e.label)}" sourceRef="${escXml(e.source)}" targetRef="${escXml(e.target)}" />`);
      }
      lines.push(`  </bpmn:collaboration>`);
    }
    lines.push(`  <bpmn:process id="${procId}" name="${escXml(model.title)}" isExecutable="false">`);
    if (lanes.length > 0) {
      lines.push(`    <bpmn:laneSet id="LaneSet_1">`);
      for (const l of lanes) {
        lines.push(`      <bpmn:lane id="${escXml(l.id)}" name="${escXml(l.label)}">`);
        for (const n of nonLanes) {
          const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
          if (cx >= l.x && cx <= l.x + l.w && cy >= l.y && cy <= l.y + l.h) {
            lines.push(`        <bpmn:flowNodeRef>${escXml(n.id)}</bpmn:flowNodeRef>`);
          }
        }
        lines.push(`      </bpmn:lane>`);
      }
      lines.push(`    </bpmn:laneSet>`);
    }
    for (const n of nonLanes) {
      const tag = tagFor(n.type);
      const docParts = [];
      if (n.role) docParts.push(`Responsable: ${n.role}`);
      if (n.duration) docParts.push(`Duración: ${n.duration}`);
      if (n.notes) docParts.push(n.notes);
      if (tag === "textAnnotation") {
        lines.push(`    <bpmn:textAnnotation id="${escXml(n.id)}"><bpmn:text>${escXml(n.label)}</bpmn:text></bpmn:textAnnotation>`);
      } else if (docParts.length > 0) {
        lines.push(`    <bpmn:${tag} id="${escXml(n.id)}" name="${escXml(n.label)}">`);
        lines.push(`      <bpmn:documentation>${escXml(docParts.join(" | "))}</bpmn:documentation>`);
        lines.push(`    </bpmn:${tag}>`);
      } else {
        lines.push(`    <bpmn:${tag} id="${escXml(n.id)}" name="${escXml(n.label)}" />`);
      }
    }
    for (const e of seqFlows) {
      lines.push(`    <bpmn:sequenceFlow id="${escXml(e.id)}" name="${escXml(e.label)}" sourceRef="${escXml(e.source)}" targetRef="${escXml(e.target)}" />`);
    }
    lines.push(`  </bpmn:process>`);
    lines.push(`  <bpmndi:BPMNDiagram id="BPMNDiagram_1">`);
    lines.push(`    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${msgFlows.length > 0 ? "Collab_1" : procId}">`);
    for (const n of model.nodes) {
      lines.push(`      <bpmndi:BPMNShape id="${escXml(n.id)}_di" bpmnElement="${escXml(n.id)}"${n.type === "lane" ? ' isHorizontal="true"' : ""}>`);
      lines.push(`        <dc:Bounds x="${Math.round(n.x)}" y="${Math.round(n.y)}" width="${Math.round(n.w)}" height="${Math.round(n.h)}" />`);
      lines.push(`      </bpmndi:BPMNShape>`);
    }
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    for (const e of model.edges) {
      const s = byId.get(e.source), t = byId.get(e.target);
      if (!s || !t) continue;
      const r = routeEdge(s, t);
      lines.push(`      <bpmndi:BPMNEdge id="${escXml(e.id)}_di" bpmnElement="${escXml(e.id)}">`);
      for (const p of r.pts) {
        lines.push(`        <di:waypoint x="${Math.round(p.x)}" y="${Math.round(p.y)}" />`);
      }
      lines.push(`      </bpmndi:BPMNEdge>`);
    }
    lines.push(`    </bpmndi:BPMNPlane>`, `  </bpmndi:BPMNDiagram>`, `</bpmn:definitions>`);
    return lines.join("\n");
  }

  function parseBpmnXml(xmlText) {
    const doc = new DOMParser().parseFromString(String(xmlText || ""), "application/xml");
    if (doc.querySelector("parsererror")) {
      throw new Error("El archivo XML BPMN no es válido");
    }
    const boundsById = new Map();
    for (const el of doc.getElementsByTagName("*")) {
      if (el.localName === "BPMNShape") {
        const ref = el.getAttribute("bpmnElement");
        const b = Array.from(el.getElementsByTagName("*")).find((c) => c.localName === "Bounds");
        if (ref && b) {
          boundsById.set(ref, {
            x: parseFloat(b.getAttribute("x") || "0") || 0,
            y: parseFloat(b.getAttribute("y") || "0") || 0,
            w: parseFloat(b.getAttribute("width") || "0") || 0,
            h: parseFloat(b.getAttribute("height") || "0") || 0,
          });
        }
      }
    }
    const procEl = Array.from(doc.getElementsByTagName("*")).find((c) => c.localName === "process");
    const title = procEl?.getAttribute("name") || "Proceso importado";
    const typeMap = {
      startEvent: "startEvent",
      intermediateCatchEvent: "intermediateEvent",
      intermediateThrowEvent: "intermediateEvent",
      boundaryEvent: "intermediateEvent",
      endEvent: "endEvent",
      task: "task",
      userTask: "task",
      serviceTask: "task",
      scriptTask: "task",
      manualTask: "task",
      businessRuleTask: "task",
      sendTask: "task",
      receiveTask: "task",
      subProcess: "subprocess",
      callActivity: "subprocess",
      exclusiveGateway: "xorGateway",
      inclusiveGateway: "xorGateway",
      eventBasedGateway: "xorGateway",
      parallelGateway: "andGateway",
      lane: "lane",
      participant: "lane",
      textAnnotation: "annotation",
    };
    const nodes = [];
    const edges = [];
    let autoIdx = 0;
    for (const el of doc.getElementsByTagName("*")) {
      const ln = el.localName;
      if (typeMap[ln]) {
        const t = typeMap[ln];
        const id = el.getAttribute("id") || uid("n");
        const def = DEFAULT_SIZES[t];
        const b = boundsById.get(id);
        let label = el.getAttribute("name") || "";
        if (ln === "textAnnotation" && !label) {
          const txtEl = Array.from(el.getElementsByTagName("*")).find((c) => c.localName === "text");
          label = txtEl?.textContent || "";
        }
        const docEl = Array.from(el.children || []).find((c) => c.localName === "documentation");
        const docText = (docEl?.textContent || "").trim();
        let role = "", duration = "", notes = docText;
        if (docText.includes(" | ")) {
          const parts = docText.split(" | ");
          const rem = [];
          for (const p of parts) {
            if (p.startsWith("Responsable:")) role = p.slice("Responsable:".length).trim();
            else if (p.startsWith("Duración:")) duration = p.slice("Duración:".length).trim();
            else rem.push(p);
          }
          notes = rem.join(" | ");
        }
        const col = autoIdx % 4, row = Math.floor(autoIdx / 4);
        if (!b) autoIdx++;
        nodes.push({
          id,
          type: t,
          label: label || def.label,
          x: b ? b.x : 70 + col * 200,
          y: b ? b.y : 70 + row * 120,
          w: b && b.w > 0 ? b.w : def.w,
          h: b && b.h > 0 ? b.h : def.h,
          role,
          duration,
          notes,
        });
      } else if (ln === "sequenceFlow" || ln === "messageFlow") {
        const s = el.getAttribute("sourceRef"), t = el.getAttribute("targetRef");
        if (s && t) {
          edges.push({
            id: el.getAttribute("id") || uid("e"),
            type: ln === "messageFlow" ? "messageFlow" : "sequenceFlow",
            source: s,
            target: t,
            label: el.getAttribute("name") || "",
            notes: "",
          });
        }
      }
    }
    return sanitizeModel({ title, nodes, edges });
  }

  function buildPdfFromJpegDataUrl(dataUrl, imgW, imgH) {
    const b64 = String(dataUrl || "").split(",")[1] || "";
    const binStr = atob(b64);
    const jpegBytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) jpegBytes[i] = binStr.charCodeAt(i);

    const pageW = 842;
    const pageH = Math.max(240, Math.round((pageW * imgH) / Math.max(1, imgW)));
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let bytePos = 0;
    const pushStr = (s) => {
      const b = enc.encode(s);
      parts.push(b);
      bytePos += b.length;
    };
    const pushBytes = (u8) => {
      parts.push(u8);
      bytePos += u8.length;
    };

    const contentStream = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    pushStr("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    offsets.push(bytePos);
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets.push(bytePos);
    pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
    offsets.push(bytePos);
    pushStr(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);
    offsets.push(bytePos);
    pushStr(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    pushBytes(jpegBytes);
    pushStr("\nendstream\nendobj\n");
    offsets.push(bytePos);
    pushStr(`5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`);

    const xrefOffset = bytePos;
    pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (let i = 1; i < offsets.length; i++) {
      pushStr(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
    }
    pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
    return new Blob(parts, { type: "application/pdf" });
  }

  window.initBpmnModeler = function initBpmnModeler(adapter = {}) {
    const canEdit = () => (typeof adapter.canEdit === "function" ? Boolean(adapter.canEdit()) : true);
    const sendSync = (jsonStr) => adapter.sendSync?.(jsonStr);
    const notify = (msg) => adapter.notify?.(msg);

    const card = document.getElementById("bpmnCard");
    const svg = document.getElementById("bpmnSvg");
    const procNameIn = document.getElementById("bpmnProcessName");
    const modeBadge = document.getElementById("bpmnModeBadge");
    const tplSel = document.getElementById("bpmnTemplateSelect");
    const hintEl = document.getElementById("bpmnStatusHint");
    const propsPanel = document.getElementById("bpmnPropsPanel");
    const btnToolsToggle = document.getElementById("btnBpmnToolsToggle");
    const btnPropsToggle = document.getElementById("btnBpmnPropsToggle");
    const btnFs = document.getElementById("btnBpmnFs");
    const btnClose = document.getElementById("btnBpmnClose");
    const propsEmpty = document.getElementById("bpmnPropsEmpty");
    const propsForm = document.getElementById("bpmnPropsForm");
    const pLabel = document.getElementById("bpmnPropLabel");
    const pRole = document.getElementById("bpmnPropRole");
    const pDur = document.getElementById("bpmnPropDur");
    const pType = document.getElementById("bpmnPropType");
    const pNotes = document.getElementById("bpmnPropNotes");
    if (!card || !svg) return { applyRemote: () => {}, open: () => {}, close: () => {}, toggle: () => {}, isOpen: () => false, setToolsCollapsed: () => {}, reset: () => {}, syncPermissions: () => {} };

    let model = { title: "Proceso principal", nodes: [], edges: [] };
    const instanceId = uid("inst");
    let localSeq = 0;
    let pendingRemote = null;
    let userDismissed = false;
    let toolsCollapsed = false;
    let lastFeaturedState = null;
    let propsOpen = false;
    let tool = "select";
    let selected = null; // { kind: "node"|"edge", id }
    let connectFromId = "";
    let zoom = 1, panX = 0, panY = 0;
    let dragState = null;
    const undoStack = [];

    const isOpen = () => card.style.display !== "none";
    function setToolsCollapsed(collapsed) {
      toolsCollapsed = Boolean(collapsed);
      card.classList.toggle("bpmn-tools-collapsed", toolsCollapsed);
      if (btnToolsToggle) {
        btnToolsToggle.setAttribute("aria-expanded", toolsCollapsed ? "false" : "true");
        btnToolsToggle.textContent = toolsCollapsed ? "🛠️ Herramientas ▸" : "🛠️ Herramientas ▾";
      }
    }
    function setPropsOpen(open) {
      propsOpen = Boolean(open);
      if (propsPanel) propsPanel.classList.toggle("hidden", !propsOpen);
      if (btnPropsToggle) {
        btnPropsToggle.setAttribute("aria-expanded", propsOpen ? "true" : "false");
        btnPropsToggle.classList.toggle("is-active", propsOpen);
      }
    }
    function setVisible(visible, fromRemote = false) {
      const next = Boolean(visible);
      if (!next) lastFeaturedState = null;
      if (!next && document.fullscreenElement === card) {
        document.exitFullscreen?.().catch(() => { });
      }
      card.style.display = next ? "flex" : "none";
      if (next) {
        syncPermissions();
        render();
      }
      adapter.onVisibilityChange?.(next, card, { fromRemote });
    }

    function snapshotUndo() {
      undoStack.push(JSON.stringify(model));
      if (undoStack.length > 40) undoStack.shift();
    }

    function commitSync() {
      localSeq += 1;
      sendSync(JSON.stringify({ ...model, _author: instanceId, _seq: localSeq }));
    }

    function setTool(nextTool) {
      tool = nextTool || "select";
      connectFromId = "";
      document.querySelectorAll(".bpmn-tool-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.bpmnTool === tool);
      });
      svg.style.cursor = tool === "pan" ? "grab" : (tool === "select" ? "default" : "crosshair");
      updateHint();
      render();
    }

    function updateHint() {
      if (!hintEl) return;
      if (!canEdit()) {
        hintEl.textContent = "Modo solo lectura · Puedes hacer zoom, mover vista y exportar (.bpmn / .svg / .png / .pdf)";
      } else if (tool === "sequenceFlow" || tool === "messageFlow") {
        hintEl.textContent = connectFromId
          ? "Ahora haz clic en el nodo destino para crear el conector (clic fuera para cancelar)"
          : "Haz clic en el nodo de origen del flujo";
      } else if (tool !== "select" && tool !== "pan") {
        hintEl.textContent = "Haz clic en el lienzo para colocar el elemento";
      } else {
        hintEl.textContent = "Arrastra nodos para mover · Doble clic para editar nombre · Suprimir para borrar";
      }
    }

    function syncPermissions() {
      const editable = canEdit();
      if (modeBadge) {
        modeBadge.textContent = editable ? "Editable" : "Solo lectura";
        modeBadge.className = editable ? "tag host" : "tag";
      }
      if (procNameIn) procNameIn.readOnly = !editable;
      if (tplSel) tplSel.disabled = !editable;
      ["btnBpmnImport", "btnBpmnUndo", "btnBpmnClear", "btnBpmnDuplicate", "btnBpmnDelete"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.style.display = editable ? "" : "none";
      });
      document.querySelectorAll(".bpmn-tool-btn").forEach((b) => {
        const t = b.dataset.bpmnTool;
        if (t !== "select" && t !== "pan") b.disabled = !editable;
      });
      if (!editable && tool !== "select" && tool !== "pan") setTool("select");
      [pLabel, pRole, pDur, pType, pNotes].forEach((el) => { if (el) el.disabled = !editable; });
      updateHint();
    }

    function syncPropsPanel() {
      if (!propsEmpty || !propsForm) return;
      if (!selected) {
        propsEmpty.classList.remove("hidden");
        propsForm.classList.add("hidden");
        return;
      }
      const item = selected.kind === "node"
        ? model.nodes.find((n) => n.id === selected.id)
        : model.edges.find((e) => e.id === selected.id);
      if (!item) {
        selected = null;
        propsEmpty.classList.remove("hidden");
        propsForm.classList.add("hidden");
        return;
      }
      propsEmpty.classList.add("hidden");
      propsForm.classList.remove("hidden");
      if (pLabel && document.activeElement !== pLabel) pLabel.value = item.label || "";
      if (pNotes && document.activeElement !== pNotes) pNotes.value = item.notes || "";
      if (pType) pType.value = item.type;
      const isEdge = selected.kind === "edge";
      document.getElementById("bpmnPropRoleWrap")?.classList.toggle("hidden", isEdge);
      document.getElementById("bpmnPropDurWrap")?.classList.toggle("hidden", isEdge);
      if (!isEdge) {
        if (pRole && document.activeElement !== pRole) pRole.value = item.role || "";
        if (pDur && document.activeElement !== pDur) pDur.value = item.duration || "";
      }
      Array.from(pType?.options || []).forEach((opt) => {
        const edgeOpt = opt.value === "sequenceFlow" || opt.value === "messageFlow";
        opt.hidden = isEdge ? !edgeOpt : edgeOpt;
      });
    }

    function renderNodesAndEdges(container, interactive = true) {
      const byId = new Map(model.nodes.map((n) => [n.id, n]));
      // 1. Lanes first (behind nodes)
      const lanes = model.nodes.filter((n) => n.type === "lane");
      const others = model.nodes.filter((n) => n.type !== "lane");

      for (const n of lanes) {
        const g = svgEl("g", { "data-node-id": n.id, style: interactive ? "cursor:move" : "" });
        const isSel = interactive && selected?.kind === "node" && selected.id === n.id;
        g.appendChild(svgEl("rect", {
          x: n.x, y: n.y, width: n.w, height: n.h, rx: 4,
          fill: "#ffffff", "fill-opacity": "0.9",
          stroke: isSel ? "#2563eb" : "#64748b", "stroke-width": isSel ? 2.5 : 1.6,
        }));
        g.appendChild(svgEl("rect", {
          x: n.x, y: n.y, width: 34, height: n.h, rx: 2,
          fill: "#e2e8f0", stroke: isSel ? "#2563eb" : "#64748b", "stroke-width": 1.2,
        }));
        const lbl = svgEl("text", {
          x: n.x + 21, y: n.y + n.h / 2,
          transform: `rotate(-90 ${n.x + 21} ${n.y + n.h / 2})`,
          "text-anchor": "middle", "font-family": "system-ui, sans-serif",
          "font-size": 12, "font-weight": 700, fill: "#1e293b",
        });
        lbl.textContent = n.label || "Área";
        g.appendChild(lbl);
        if (isSel && canEdit()) {
          g.appendChild(svgEl("rect", {
            x: n.x + n.w - 10, y: n.y + n.h - 10, width: 10, height: 10, rx: 2,
            fill: "#2563eb", "data-resize-id": n.id, style: "cursor:nwse-resize",
          }));
        }
        container.appendChild(g);
      }

      // 2. Edges
      for (const e of model.edges) {
        const s = byId.get(e.source), t = byId.get(e.target);
        if (!s || !t) continue;
        const r = routeEdge(s, t);
        const isSel = interactive && selected?.kind === "edge" && selected.id === e.id;
        const g = svgEl("g", { "data-edge-id": e.id, style: interactive ? "cursor:pointer" : "" });
        if (interactive) {
          g.appendChild(svgEl("path", {
            d: r.d, fill: "none", stroke: "transparent", "stroke-width": 14,
          }));
        }
        const isMsg = e.type === "messageFlow";
        g.appendChild(svgEl("path", {
          d: r.d,
          fill: "none",
          stroke: isSel ? "#2563eb" : (isMsg ? "#475569" : "#1e293b"),
          "stroke-width": isSel ? 2.8 : 1.9,
          "stroke-dasharray": isMsg ? "6 4" : undefined,
          "marker-end": isMsg ? "url(#bpmnArrowMsg)" : (isSel ? "url(#bpmnArrowSel)" : "url(#bpmnArrow)"),
          "marker-start": isMsg ? "url(#bpmnCircleStart)" : undefined,
        }));
        if (e.label) {
          const pillW = Math.max(28, e.label.length * 7 + 12);
          g.appendChild(svgEl("rect", {
            x: r.lx - pillW / 2, y: r.ly - 10, width: pillW, height: 18, rx: 5,
            fill: "#ffffff", stroke: isSel ? "#2563eb" : "#cbd5e1", "stroke-width": 1,
          }));
          const lt = svgEl("text", {
            x: r.lx, y: r.ly + 3, "text-anchor": "middle",
            "font-family": "system-ui, sans-serif", "font-size": 11, "font-weight": 600, fill: "#0f172a",
          });
          lt.textContent = e.label;
          g.appendChild(lt);
        }
        container.appendChild(g);
      }

      // 3. Nodes (events, tasks, gateways, annotations)
      for (const n of others) {
        const g = svgEl("g", { "data-node-id": n.id, style: interactive ? "cursor:move" : "" });
        const isSel = interactive && selected?.kind === "node" && selected.id === n.id;
        const isConnSrc = interactive && connectFromId === n.id;
        const strokeCol = isConnSrc ? "#16a34a" : (isSel ? "#2563eb" : "#0f172a");
        const cx = n.x + n.w / 2, cy = n.y + n.h / 2;

        if (n.type === "startEvent" || n.type === "intermediateEvent" || n.type === "endEvent") {
          const r = Math.min(n.w, n.h) / 2;
          const evStroke = n.type === "startEvent" ? "#15803d" : (n.type === "endEvent" ? "#b91c1c" : "#b45309");
          const evFill = n.type === "startEvent" ? "#dcfce7" : (n.type === "endEvent" ? "#fee2e2" : "#fef3c7");
          g.appendChild(svgEl("circle", {
            cx, cy, r, fill: evFill,
            stroke: isSel || isConnSrc ? strokeCol : evStroke,
            "stroke-width": n.type === "endEvent" ? 4 : 2.2,
          }));
          if (n.type === "intermediateEvent") {
            g.appendChild(svgEl("circle", {
              cx, cy, r: Math.max(8, r - 4.5), fill: "none", stroke: evStroke, "stroke-width": 1.6,
            }));
          }
          if (n.label) {
            const lt = svgEl("text", {
              x: cx, y: n.y + n.h + 15, "text-anchor": "middle",
              "font-family": "system-ui, sans-serif", "font-size": 11.5, "font-weight": 600, fill: "#0f172a",
            });
            lt.textContent = n.label;
            g.appendChild(lt);
          }
        } else if (n.type === "xorGateway" || n.type === "andGateway") {
          const pts = `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`;
          g.appendChild(svgEl("polygon", {
            points: pts, fill: "#fef9c3",
            stroke: isSel || isConnSrc ? strokeCol : "#a16207", "stroke-width": isSel ? 2.8 : 2.1,
          }));
          const mark = svgEl("text", {
            x: cx, y: cy + 7, "text-anchor": "middle",
            "font-family": "system-ui, sans-serif", "font-size": 21, "font-weight": 700, fill: "#713f12",
          });
          mark.textContent = n.type === "xorGateway" ? "×" : "+";
          g.appendChild(mark);
          if (n.label) {
            const lt = svgEl("text", {
              x: cx, y: n.y + n.h + 15, "text-anchor": "middle",
              "font-family": "system-ui, sans-serif", "font-size": 11.5, "font-weight": 600, fill: "#0f172a",
            });
            lt.textContent = n.label;
            g.appendChild(lt);
          }
        } else if (n.type === "annotation") {
          g.appendChild(svgEl("rect", {
            x: n.x, y: n.y, width: n.w, height: n.h, rx: 4,
            fill: "#fffbeb", stroke: isSel ? strokeCol : "#d97706", "stroke-width": isSel ? 2.4 : 1.4,
            "stroke-dasharray": "4 3",
          }));
          const lines = wrapLines(n.label, Math.max(12, Math.floor((n.w - 16) / 7)));
          lines.forEach((ln, idx) => {
            const lt = svgEl("text", {
              x: n.x + 10, y: n.y + 21 + idx * 15,
              "font-family": "system-ui, sans-serif", "font-size": 11.5, fill: "#78350f",
            });
            lt.textContent = ln;
            g.appendChild(lt);
          });
        } else {
          // Task or Subprocess
          g.appendChild(svgEl("rect", {
            x: n.x, y: n.y, width: n.w, height: n.h, rx: 10,
            fill: n.type === "subprocess" ? "#eff6ff" : "#ffffff",
            stroke: isSel || isConnSrc ? strokeCol : "#1d4ed8", "stroke-width": isSel ? 2.8 : 2,
          }));
          const lines = wrapLines(n.label, Math.max(12, Math.floor((n.w - 20) / 7)));
          const startY = cy - ((lines.length - 1) * 14) / 2 + (n.role || n.duration ? -4 : 4);
          lines.forEach((ln, idx) => {
            const lt = svgEl("text", {
              x: cx, y: startY + idx * 14, "text-anchor": "middle",
              "font-family": "system-ui, sans-serif", "font-size": 12.5, "font-weight": 600, fill: "#0f172a",
            });
            lt.textContent = ln;
            g.appendChild(lt);
          });
          if (n.role || n.duration) {
            const sub = [n.role, n.duration].filter(Boolean).join(" · ");
            const st = svgEl("text", {
              x: cx, y: n.y + n.h - 10, "text-anchor": "middle",
              "font-family": "system-ui, sans-serif", "font-size": 10.5, fill: "#475569",
            });
            st.textContent = sub;
            g.appendChild(st);
          }
          if (n.type === "subprocess") {
            g.appendChild(svgEl("rect", {
              x: cx - 7, y: n.y + n.h - 15, width: 14, height: 12, rx: 2,
              fill: "#dbeafe", stroke: "#1d4ed8", "stroke-width": 1.1,
            }));
            const plus = svgEl("text", {
              x: cx, y: n.y + n.h - 5.5, "text-anchor": "middle",
              "font-family": "system-ui, sans-serif", "font-size": 11, "font-weight": 700, fill: "#1e40af",
            });
            plus.textContent = "+";
            g.appendChild(plus);
          }
        }
        if (isSel && canEdit() && n.type !== "startEvent" && n.type !== "intermediateEvent" && n.type !== "endEvent" && n.type !== "xorGateway" && n.type !== "andGateway") {
          g.appendChild(svgEl("rect", {
            x: n.x + n.w - 10, y: n.y + n.h - 10, width: 10, height: 10, rx: 2,
            fill: "#2563eb", "data-resize-id": n.id, style: "cursor:nwse-resize",
          }));
        }
        container.appendChild(g);
      }
    }

    function appendMarkerDefs(rootSvg) {
      const defs = svgEl("defs");
      const mkMarker = (id, fill, hollow = false) => {
        const m = svgEl("marker", {
          id, viewBox: "0 0 10 10", refX: 9, refY: 5,
          markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse",
        });
        m.appendChild(svgEl("path", {
          d: "M 0 1 L 10 5 L 0 9 z",
          fill: hollow ? "#ffffff" : fill,
          stroke: fill, "stroke-width": hollow ? 1.5 : 0,
        }));
        return m;
      };
      defs.appendChild(mkMarker("bpmnArrow", "#1e293b"));
      defs.appendChild(mkMarker("bpmnArrowSel", "#2563eb"));
      defs.appendChild(mkMarker("bpmnArrowMsg", "#475569", true));
      const cMark = svgEl("marker", {
        id: "bpmnCircleStart", viewBox: "0 0 10 10", refX: 5, refY: 5,
        markerWidth: 6, markerHeight: 6,
      });
      cMark.appendChild(svgEl("circle", { cx: 5, cy: 5, r: 3.5, fill: "#ffffff", stroke: "#475569", "stroke-width": 1.6 }));
      defs.appendChild(cMark);

      const pat = svgEl("pattern", { id: "bpmnDots", width: 24, height: 24, patternUnits: "userSpaceOnUse" });
      pat.appendChild(svgEl("circle", { cx: 12, cy: 12, r: 1, fill: "#cbd5e1" }));
      defs.appendChild(pat);
      rootSvg.appendChild(defs);
    }

    function render() {
      if (procNameIn && document.activeElement !== procNameIn) procNameIn.value = model.title || "Proceso principal";
      svg.innerHTML = "";
      appendMarkerDefs(svg);
      svg.appendChild(svgEl("rect", { width: "100%", height: "100%", fill: "url(#bpmnDots)", "data-bg": "1" }));
      const vp = svgEl("g", { transform: `translate(${panX}, ${panY}) scale(${zoom})` });
      renderNodesAndEdges(vp, true);
      svg.appendChild(vp);
      const zBtn = document.getElementById("btnBpmnZoomReset");
      if (zBtn) zBtn.textContent = `${Math.round(zoom * 100)}%`;
      syncPropsPanel();
    }

    function clientToSvg(clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      return {
        x: (clientX - rect.left - panX) / zoom,
        y: (clientY - rect.top - panY) / zoom,
      };
    }

    function deleteSelected() {
      if (!canEdit() || !selected) return;
      snapshotUndo();
      if (selected.kind === "node") {
        const nid = selected.id;
        model.nodes = model.nodes.filter((n) => n.id !== nid);
        model.edges = model.edges.filter((e) => e.source !== nid && e.target !== nid);
      } else {
        model.edges = model.edges.filter((e) => e.id !== selected.id);
      }
      selected = null;
      render();
      commitSync();
    }

    function buildExportSvgAndBounds() {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of model.nodes) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.w);
        maxY = Math.max(maxY, n.y + n.h + 24);
      }
      if (!Number.isFinite(minX)) {
        minX = 0; minY = 0; maxX = 800; maxY = 420;
      }
      const pad = 42;
      const vx = Math.floor(minX - pad);
      const vy = Math.floor(minY - pad - 34);
      const vw = Math.max(640, Math.ceil(maxX - minX + pad * 2));
      const vh = Math.max(360, Math.ceil(maxY - minY + pad * 2 + 34));

      const outSvg = svgEl("svg", {
        xmlns: SVG_NS, width: vw, height: vh, viewBox: `${vx} ${vy} ${vw} ${vh}`,
      });
      appendMarkerDefs(outSvg);
      outSvg.appendChild(svgEl("rect", { x: vx, y: vy, width: vw, height: vh, fill: "#ffffff" }));
      const hdr = svgEl("text", {
        x: vx + 22, y: vy + 28,
        "font-family": "system-ui, sans-serif", "font-size": 17, "font-weight": 700, fill: "#0f172a",
      });
      hdr.textContent = `BPMN 2.0 — ${model.title || "Proceso"}`;
      outSvg.appendChild(hdr);
      renderNodesAndEdges(outSvg, false);
      const xml = new XMLSerializer().serializeToString(outSvg);
      return { svgStr: `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`, w: vw, h: vh };
    }

    function renderExportCanvas(scale = 2) {
      return new Promise((resolve, reject) => {
        const { svgStr, w, h } = buildExportSvgAndBounds();
        const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          try {
            const cw = Math.round(w * scale), ch = Math.round(h * scale);
            const c = document.createElement("canvas");
            c.width = cw; c.height = ch;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            URL.revokeObjectURL(url);
            resolve({ canvas: c, w: cw, h: ch });
          } catch (err) {
            URL.revokeObjectURL(url);
            reject(err);
          }
        };
        img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
        img.src = url;
      });
    }

    function triggerDownload(blob, ext) {
      const slug = (model.title || "proceso-bpmn").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "proceso-bpmn";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
    }

    const capturePtr = (e) => {
      try { if (e?.pointerId != null) svg.setPointerCapture?.(e.pointerId); } catch (_) { }
    };

    svg.addEventListener("pointerdown", (e) => {
      if (e.button === 1 || tool === "pan" || (e.button === 0 && e.shiftKey)) {
        dragState = { mode: "pan", startX: e.clientX, startY: e.clientY, origPanX: panX, origPanY: panY, pointerId: e.pointerId };
        capturePtr(e);
        return;
      }
      const resizeId = e.target?.getAttribute?.("data-resize-id");
      if (resizeId && canEdit()) {
        const node = model.nodes.find((n) => n.id === resizeId);
        if (!node) return;
        snapshotUndo();
        const pt = clientToSvg(e.clientX, e.clientY);
        dragState = { mode: "resize", node, startX: pt.x, startY: pt.y, origW: node.w, origH: node.h, moved: false, pointerId: e.pointerId };
        capturePtr(e);
        return;
      }

      const nodeG = e.target?.closest?.("[data-node-id]");
      const edgeG = e.target?.closest?.("[data-edge-id]");
      const nodeId = nodeG?.getAttribute?.("data-node-id") || "";
      const edgeId = edgeG?.getAttribute?.("data-edge-id") || "";

      if ((tool === "sequenceFlow" || tool === "messageFlow") && canEdit()) {
        if (!nodeId) {
          connectFromId = "";
          updateHint();
          render();
          return;
        }
        if (!connectFromId) {
          connectFromId = nodeId;
          selected = { kind: "node", id: nodeId };
          updateHint();
          render();
          return;
        }
        if (connectFromId !== nodeId) {
          snapshotUndo();
          const newEdge = { id: uid("e"), type: tool, source: connectFromId, target: nodeId, label: "", notes: "" };
          model.edges.push(newEdge);
          selected = { kind: "edge", id: newEdge.id };
          connectFromId = "";
          setTool("select");
          commitSync();
        }
        return;
      }

      if (tool !== "select" && tool !== "pan" && canEdit()) {
        const def = DEFAULT_SIZES[tool];
        if (def) {
          snapshotUndo();
          const pt = clientToSvg(e.clientX, e.clientY);
          const n = {
            id: uid("n"),
            type: tool,
            label: def.label,
            x: Math.round((pt.x - def.w / 2) / 8) * 8,
            y: Math.round((pt.y - def.h / 2) / 8) * 8,
            w: def.w,
            h: def.h,
            role: "",
            duration: "",
            notes: "",
          };
          model.nodes.push(n);
          selected = { kind: "node", id: n.id };
          setTool("select");
          commitSync();
          return;
        }
      }

      if (nodeId) {
        const alreadySel = selected?.kind === "node" && selected.id === nodeId;
        if (canEdit()) {
          const node = model.nodes.find((n) => n.id === nodeId);
          if (node) {
            const pt = clientToSvg(e.clientX, e.clientY);
            dragState = { mode: "move", node, startX: pt.x, startY: pt.y, origX: node.x, origY: node.y, moved: false, pointerId: e.pointerId };
            capturePtr(e);
          }
        }
        selected = { kind: "node", id: nodeId };
        if (!alreadySel) render();
      } else if (edgeId) {
        selected = { kind: "edge", id: edgeId };
        render();
      } else if (selected) {
        selected = null;
        render();
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (!dragState) return;
      if (dragState.mode === "pan") {
        panX = dragState.origPanX + (e.clientX - dragState.startX);
        panY = dragState.origPanY + (e.clientY - dragState.startY);
        render();
      } else if (dragState.mode === "move" && dragState.node) {
        const pt = clientToSvg(e.clientX, e.clientY);
        if (!dragState.moved && Math.hypot(pt.x - dragState.startX, pt.y - dragState.startY) > 3) {
          snapshotUndo();
          dragState.moved = true;
        }
        if (dragState.moved) {
          dragState.node.x = Math.round((dragState.origX + (pt.x - dragState.startX)) / 8) * 8;
          dragState.node.y = Math.round((dragState.origY + (pt.y - dragState.startY)) / 8) * 8;
          render();
        }
      } else if (dragState.mode === "resize" && dragState.node) {
        const pt = clientToSvg(e.clientX, e.clientY);
        dragState.moved = true;
        dragState.node.w = Math.max(80, Math.round((dragState.origW + (pt.x - dragState.startX)) / 8) * 8);
        dragState.node.h = Math.max(44, Math.round((dragState.origH + (pt.y - dragState.startY)) / 8) * 8);
        render();
      }
    });

    const endDrag = (e) => {
      if (!dragState) return;
      const changed = dragState.moved;
      const pid = dragState.pointerId;
      dragState = null;
      try { if (pid != null && svg.hasPointerCapture?.(pid)) svg.releasePointerCapture(pid); } catch (_) { }
      if (changed) {
        pendingRemote = null;
        commitSync();
      } else if (pendingRemote) {
        const queued = pendingRemote;
        pendingRemote = null;
        applyRemoteModel(queued);
      }
    };
    svg.addEventListener("pointerup", endDrag);
    svg.addEventListener("pointercancel", endDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("blur", endDrag);
    svg.addEventListener("dblclick", (e) => {
      if (!canEdit()) return;
      const hasSel = e.target?.closest?.("[data-node-id], [data-edge-id]");
      if (hasSel && pLabel) {
        setPropsOpen(true);
        pLabel.focus();
        pLabel.select();
      }
    });
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      zoom = Math.max(0.4, Math.min(2.2, Number((zoom * factor).toFixed(2))));
      render();
    }, { passive: false });

    document.querySelectorAll(".bpmn-tool-btn").forEach((b) => {
      b.addEventListener("click", () => setTool(b.dataset.bpmnTool));
    });
    document.getElementById("btnBpmnZoomIn")?.addEventListener("click", () => { zoom = Math.min(2.2, zoom + 0.15); render(); });
    document.getElementById("btnBpmnZoomOut")?.addEventListener("click", () => { zoom = Math.max(0.4, zoom - 0.15); render(); });
    document.getElementById("btnBpmnZoomReset")?.addEventListener("click", () => { zoom = 1; panX = 0; panY = 0; render(); });

    procNameIn?.addEventListener("input", () => {
      if (!canEdit()) return;
      model.title = procNameIn.value.slice(0, 90);
      commitSync();
    });

    const bindProp = (el, key) => {
      el?.addEventListener("input", () => {
        if (!canEdit() || !selected) return;
        const item = selected.kind === "node"
          ? model.nodes.find((n) => n.id === selected.id)
          : model.edges.find((e) => e.id === selected.id);
        if (!item) return;
        item[key] = el.value;
        render();
        commitSync();
      });
    };
    bindProp(pLabel, "label");
    bindProp(pRole, "role");
    bindProp(pDur, "duration");
    bindProp(pNotes, "notes");
    pType?.addEventListener("change", () => {
      if (!canEdit() || !selected) return;
      const item = selected.kind === "node"
        ? model.nodes.find((n) => n.id === selected.id)
        : model.edges.find((e) => e.id === selected.id);
      if (!item) return;
      snapshotUndo();
      item.type = pType.value;
      if (selected.kind === "node" && DEFAULT_SIZES[item.type]) {
        const d = DEFAULT_SIZES[item.type];
        item.w = d.w; item.h = d.h;
      }
      render();
      commitSync();
    });

    document.getElementById("btnBpmnUndo")?.addEventListener("click", () => {
      if (!canEdit() || undoStack.length === 0) return;
      model = sanitizeModel(undoStack.pop());
      selected = null;
      render();
      commitSync();
    });
    document.getElementById("btnBpmnClear")?.addEventListener("click", () => {
      if (!canEdit()) return;
      snapshotUndo();
      model = { title: model.title || "Proceso principal", nodes: [], edges: [] };
      selected = null;
      render();
      commitSync();
    });
    document.getElementById("btnBpmnDuplicate")?.addEventListener("click", () => {
      if (!canEdit() || !selected || selected.kind !== "node") return;
      const orig = model.nodes.find((n) => n.id === selected.id);
      if (!orig) return;
      snapshotUndo();
      const copy = { ...orig, id: uid("n"), x: orig.x + 28, y: orig.y + 28 };
      model.nodes.push(copy);
      selected = { kind: "node", id: copy.id };
      render();
      commitSync();
    });
    document.getElementById("btnBpmnDelete")?.addEventListener("click", deleteSelected);

    tplSel?.addEventListener("change", () => {
      const k = tplSel.value;
      tplSel.value = "";
      if (!k || !TEMPLATES[k] || !canEdit()) return;
      snapshotUndo();
      model = sanitizeModel(TEMPLATES[k]);
      selected = null;
      zoom = 1; panX = 0; panY = 0;
      render();
      commitSync();
      notify(`🧩 Plantilla "${model.title}" cargada`);
    });

    const fileIn = document.getElementById("bpmnFileInput");
    document.getElementById("btnBpmnImport")?.addEventListener("click", () => fileIn?.click());
    fileIn?.addEventListener("change", async () => {
      const file = fileIn.files?.[0];
      fileIn.value = "";
      if (!file || !canEdit()) return;
      try {
        const txt = await file.text();
        snapshotUndo();
        model = txt.trim().startsWith("{") ? sanitizeModel(txt) : parseBpmnXml(txt);
        selected = null;
        zoom = 1; panX = 0; panY = 0;
        render();
        commitSync();
        notify(`📤 Diagrama "${model.title}" importado`);
      } catch (err) {
        notify("Error importando diagrama: " + (err?.message || err));
      }
    });

    document.getElementById("btnBpmnExportXml")?.addEventListener("click", () => {
      triggerDownload(new Blob([buildBpmnXml(model)], { type: "application/xml;charset=utf-8" }), "bpmn");
      notify("📄 Archivo .bpmn descargado");
    });
    document.getElementById("btnBpmnExportSvg")?.addEventListener("click", () => {
      const { svgStr } = buildExportSvgAndBounds();
      triggerDownload(new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" }), "svg");
      notify("🖼️ Imagen vectorial .svg descargada");
    });
    document.getElementById("btnBpmnExportPng")?.addEventListener("click", async () => {
      try {
        const { canvas } = await renderExportCanvas(2);
        canvas.toBlob((blob) => {
          if (blob) triggerDownload(blob, "png");
          notify("🖼️ Imagen .png descargada");
        }, "image/png");
      } catch (err) {
        notify("Error exportando PNG: " + (err?.message || err));
      }
    });
    document.getElementById("btnBpmnExportPdf")?.addEventListener("click", async () => {
      try {
        const { canvas, w, h } = await renderExportCanvas(2);
        const jpegUrl = canvas.toDataURL("image/jpeg", 0.94);
        const pdfBlob = buildPdfFromJpegDataUrl(jpegUrl, w, h);
        triggerDownload(pdfBlob, "pdf");
        notify("📕 Diagrama exportado a PDF");
      } catch (err) {
        notify("Error exportando PDF: " + (err?.message || err));
      }
    });

    card.addEventListener("click", (e) => {
      if (e.target.closest("button, input, select, textarea, .wb-toolbar")) return;
      if (!card.classList.contains("is-featured")) {
        adapter.onRequestFeature?.(card);
      }
    });
    btnToolsToggle?.addEventListener("click", (e) => {
      e.stopPropagation();
      setToolsCollapsed(!toolsCollapsed);
    });
    btnPropsToggle?.addEventListener("click", (e) => {
      e.stopPropagation();
      setPropsOpen(!propsOpen);
    });
    btnFs?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (document.fullscreenElement === card) document.exitFullscreen?.().catch(() => { });
      else card.requestFullscreen?.().catch(() => { });
    });
    btnClose?.addEventListener("click", (e) => {
      e.stopPropagation();
      userDismissed = true;
      setVisible(false);
    });
    document.addEventListener("keydown", (e) => {
      if (!isOpen()) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select";
      const insideCard = card.contains(document.activeElement) || e.target === document.body;
      if (e.key === "Escape" && insideCard) {
        if (document.fullscreenElement === card) document.exitFullscreen?.().catch(() => { });
        else { userDismissed = true; setVisible(false); }
        return;
      }
      if (!inField && insideCard && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        deleteSelected();
      } else if (!inField && insideCard && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        document.getElementById("btnBpmnUndo")?.click();
      }
    });

    function applyRemoteModel(rawJson) {
      if (!rawJson) return;
      try {
        const parsed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
        if (parsed && parsed._author === instanceId && Number(parsed._seq || 0) <= localSeq) return;
        if (dragState) {
          pendingRemote = rawJson;
          return;
        }
        const next = sanitizeModel(parsed);
        if (JSON.stringify(next) === JSON.stringify(model)) return;
        model = next;
        if (!isOpen() && !userDismissed && (model.nodes.length > 0 || model.edges.length > 0)) {
          setVisible(true, true);
        } else if (isOpen()) {
          render();
        }
      } catch (_) { }
    }

    return {
      open() {
        userDismissed = false;
        setVisible(true);
      },
      close() {
        setVisible(false);
      },
      toggle() {
        if (isOpen()) { userDismissed = true; setVisible(false); }
        else { userDismissed = false; setVisible(true); }
      },
      isOpen,
      setToolsCollapsed,
      syncFeaturedLayout(isFeatured) {
        if (lastFeaturedState !== isFeatured) {
          lastFeaturedState = isFeatured;
          setToolsCollapsed(!isFeatured);
        }
      },
      applyRemote: applyRemoteModel,
      reset() {
        model = { title: "Proceso principal", nodes: [], edges: [] };
        selected = null;
        undoStack.length = 0;
        userDismissed = false;
        setVisible(false);
      },
      syncPermissions,
    };
  };
})();

// SPDX-License-Identifier: MPL-2.0
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const number = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 });
  const money = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
  const channelOrder = ["POS Cash", "POS Card", "POS Complimentary", "Online"];
  const channelColors = ["#23866b", "#dc9630", "#9165c8", "#2878bd"];
  const periods = ["overall", "today", "yesterday", "week", "month", "date", "custom"];
  const periodLabels = {
    overall: "Overall",
    today: "Today",
    yesterday: "Yesterday",
    week: "Last 7 days",
    month: "Last 30 days",
    date: "Selected date",
    custom: "Custom range",
  };
  const dayFormat = new Intl.DateTimeFormat("en-LK", {
    timeZone: "Asia/Colombo",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const shortDayFormat = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    day: "numeric",
    month: "short",
  });
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  let exactDate = null;
  let chartMeasure = "tickets";
  let summary = null;
  let period = "overall";
  let loadFailed = false;
  let customRange = null;
  let activeView = null;
  let selectedBar = null;
  let accessRevision = 0;
  let activeLoadController = null;

  function showOpening(message = "Loading your sales summary…") {
    $("pin-gate").hidden = false;
    $("pin-gate").setAttribute("aria-busy", "true");
    $("gate-status").textContent = message;
    $("gate-loading").hidden = false;
    $("pin-form").hidden = true;
    $("gate-retry").hidden = true;
    $("pin-error").hidden = true;
  }

  function showGate(message, allowPin = false) {
    summary = null;
    activeView = null;
    selectedBar = null;
    $("sales-page").hidden = true;
    $("logout-button").hidden = true;
    $("sample-badge").hidden = true;
    $("pin-gate").hidden = false;
    $("pin-gate").setAttribute("aria-busy", "false");
    $("gate-loading").hidden = true;
    $("gate-status").textContent = message;
    $("pin-form").hidden = !allowPin;
    $("gate-retry").hidden = allowPin;
    $("portal-pin").value = "";
    $("pin-error").hidden = true;
    if (allowPin) $("portal-pin").focus();
  }

  async function requestPortalJSON(url, options, controller) {
    let timeout;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetch(url, {
            cache: "no-store",
            credentials: "same-origin",
            ...options,
            signal: controller.signal,
          });
          return { ok: response.ok, status: response.status, data: response.ok ? await response.json() : null };
        })(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(new Error("Portal request timed out"));
          }, 8000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  function shiftDate(date, days) {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  }

  function validDate(date) {
    return (
      typeof date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(`${date}T12:00:00Z`)) &&
      shiftDate(date, 0) === date
    );
  }

  function formatDay(date) {
    return dayFormat.format(new Date(`${date}T12:00:00Z`));
  }

  function sum(rows, field) {
    return rows.reduce((total, row) => total + row[field], 0);
  }

  function localDate() {
    const parts = Object.fromEntries(
      dateParts.formatToParts(new Date()).map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function valueIsCount(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function valueIsMoney(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function readSummary(data) {
    if (
      !data ||
      !Number.isFinite(Date.parse(data.generatedAt)) ||
      data.timezone !== "Asia/Colombo" ||
      !validDate(data.reportDate) ||
      !valueIsCount(data.awaitingReview) ||
      typeof data.sample !== "boolean" ||
      (data.sample === false &&
        (data.schemaVersion !== 2 ||
          data.complete !== true ||
          !Number.isFinite(Date.parse(data.salesCutoffAt)) ||
          !Number.isFinite(Date.parse(data.inventoryObservedAt)))) ||
      !Array.isArray(data.days) ||
      data.days.length < 1 ||
      data.days.length > 366 ||
      !data.hourly ||
      typeof data.hourly !== "object" ||
      (data.todayPreviousSales !== null && !valueIsMoney(data.todayPreviousSales))
    ) {
      throw new Error("Summary unavailable");
    }
    const inventory = data.inventory;
    if (
      !inventory ||
      !valueIsCount(inventory.capacity) ||
      !valueIsCount(inventory.remainingSeats) ||
      !Array.isArray(inventory.categories) ||
      inventory.categories.length > 12 ||
      inventory.remainingSeats > inventory.capacity
    ) {
      throw new Error("Summary unavailable");
    }
    const inventoryIds = new Set();
    for (const item of inventory.categories) {
      if (
        !item ||
        typeof item.id !== "string" ||
        inventoryIds.has(item.id) ||
        !valueIsCount(item.capacity) ||
        !valueIsCount(item.remainingSeats) ||
        item.remainingSeats > item.capacity
      ) {
        throw new Error("Summary unavailable");
      }
      inventoryIds.add(item.id);
    }
    for (const key of ["capacity", "remainingSeats"]) {
      if (inventory.categories.reduce((sum, item) => sum + item[key], 0) !== inventory[key])
        throw new Error("Summary unavailable");
    }
    for (const [index, view] of data.days.entries()) {
      if (
        !view ||
        !valueIsMoney(view.confirmedSales) ||
        !valueIsCount(view.paidTickets) || !valueIsCount(view.complimentaryTickets) ||
        !valueIsCount(view.approvedOrders) ||
        view.approvedOrders > view.paidTickets + (view.complimentaryTickets || 0) ||
        !validDate(view.date) ||
        view.date > data.reportDate ||
        (index && view.date !== shiftDate(data.days[index - 1].date, 1)) ||
        !Array.isArray(view.channels) ||
        view.channels.length !== 4 ||
        !Array.isArray(view.verifiers) ||
        view.verifiers.length > 100 ||
        !Array.isArray(view.operators) ||
        view.operators.length > 100 ||
        !Array.isArray(view.categories) ||
        view.categories.length !== inventoryIds.size
      ) {
        throw new Error("Summary unavailable");
      }
      const channelLabels = new Set();
      for (const row of view.channels) {
        if (
          !row ||
          !channelOrder.includes(row.label) ||
          channelLabels.has(row.label) ||
          !valueIsCount(row.approvedOrders) ||
          row.approvedOrders > row.paidTickets + (row.complimentaryTickets || 0) ||
          !valueIsCount(row.complimentaryTickets || 0) ||
          !valueIsCount(row.paidTickets) || !valueIsCount(row.complimentaryTickets) ||
          !valueIsMoney(row.sales)
        )
          throw new Error("Summary unavailable");
        channelLabels.add(row.label);
      }
      const categoryIds = new Set();
      for (const row of view.categories) {
        if (
          !row ||
          typeof row.label !== "string" ||
          row.label.length > 60 ||
          !inventoryIds.has(row.id) ||
          categoryIds.has(row.id) ||
          !valueIsCount(row.paidTickets) || !valueIsCount(row.complimentaryTickets)
        )
          throw new Error("Summary unavailable");
        categoryIds.add(row.id);
      }
      for (const field of ["verifiers", "operators"]) {
        const names = new Set();
        for (const row of view[field]) {
          if (
            !row ||
            typeof row.name !== "string" ||
            !row.name.trim() ||
            row.name.length > 254 ||
            names.has(row.name) ||
            !valueIsCount(row.approvedOrders) ||
            !valueIsCount(row.paidTickets) || !valueIsCount(row.complimentaryTickets) ||
            row.approvedOrders > row.paidTickets + (row.complimentaryTickets || 0) ||
            !valueIsMoney(row.sales)
          )
            throw new Error("Summary unavailable");
          names.add(row.name);
        }
      }
      const online = view.channels.find((row) => row.label === "Online");
      const counter = view.channels.filter((row) => row.label !== "Online");
      if (
        sum(view.channels, "paidTickets") !== view.paidTickets ||
        Math.abs(sum(view.channels, "sales") - view.confirmedSales) > 0.01 ||
        sum(view.categories, "paidTickets") !== view.paidTickets ||
        sum(view.categories, "complimentaryTickets") !== view.complimentaryTickets ||
        sum(view.channels, "complimentaryTickets") !== view.complimentaryTickets ||
        view.channels.some(row => row.label === "POS Complimentary" && row.sales !== 0) ||
        sum(view.channels, "approvedOrders") !== view.approvedOrders ||
        sum(view.verifiers, "approvedOrders") !== online.approvedOrders ||
        sum(view.verifiers, "paidTickets") !== online.paidTickets ||
        Math.abs(sum(view.verifiers, "sales") - online.sales) > 0.01 ||
        sum(view.operators, "approvedOrders") !== sum(counter, "approvedOrders") ||
        sum(view.operators, "paidTickets") !== sum(counter, "paidTickets") ||
        Math.abs(sum(view.operators, "sales") - sum(counter, "sales")) > 0.01 ||
        (view.paidTickets > 0 && view.approvedOrders === 0)
      ) {
        throw new Error("Summary unavailable");
      }
    }
    if (data.days[data.days.length - 1].date !== data.reportDate)
      throw new Error("Summary unavailable");
    for (const [date, points] of Object.entries(data.hourly)) {
      const day = data.days.find((row) => row.date === date);
      if (!day || !Array.isArray(points) || points.length < 1 || points.length > 24)
        throw new Error("Summary unavailable");
      const labels = new Set();
      for (const point of points) {
        if (
          !point ||
          typeof point.label !== "string" ||
          point.label.length > 12 ||
          labels.has(point.label) ||
          !valueIsMoney(point.sales) || !Array.isArray(point.channels) || point.channels.length !== 4
        )
          throw new Error("Summary unavailable");
        labels.add(point.label);
      }
      if (Math.abs(sum(points, "sales") - day.confirmedSales) > 0.01)
        throw new Error("Summary unavailable");
    }
    return data;
  }

  function groupRows(days, field, identity) {
    const groups = new Map();
    for (const day of days)
      for (const item of day[field]) {
        const row = groups.get(item[identity]) || {
          ...item,
          paidTickets: 0,
          approvedOrders: 0,
          sales: 0,
          complimentaryTickets: 0,
        };
        row.paidTickets += item.paidTickets;
        row.complimentaryTickets += item.complimentaryTickets || 0;
        row.approvedOrders += item.approvedOrders || 0;
        row.sales += item.sales || 0;
        groups.set(item[identity], row);
      }
    return [...groups.values()];
  }

  function getView() {
    const earliest = summary.days[0].date;
    let start = earliest,
      end = summary.reportDate;
    if (period === "today") start = end;
    if (period === "date") start = end = exactDate;
    if (period === "yesterday") start = end = shiftDate(end, -1);
    if (period === "week") start = shiftDate(end, -6);
    if (period === "month") start = shiftDate(end, -29);
    if (period === "custom") {
      start = customRange.start;
      end = customRange.end;
    }
    const clipped = start < earliest;
    if (clipped) start = earliest;
    const days = summary.days.filter((day) => day.date >= start && day.date <= end);
    const hourPoints = ["today", "yesterday", "date"].includes(period) ? summary.hourly[end] : null;
    const trendDays = period === "overall" ? days.slice(-30) : days;
    const trend = hourPoints
      ? hourPoints.map((point) => ({ ...point, detailLabel: `${formatDay(end)} · ${point.label}` }))
      : trendDays.map((day) => ({
          label: shortDayFormat.format(new Date(`${day.date}T12:00:00Z`)),
          detailLabel: formatDay(day.date),
          sales: day.confirmedSales,
          channels: day.channels,
          paidTickets: day.paidTickets,
          approvedOrders: day.approvedOrders,
        }));
    const duration = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    const previousStart = shiftDate(start, -duration),
      previousEnd = shiftDate(start, -1);
    let previousSales =
      previousStart >= earliest
        ? sum(
            summary.days.filter((day) => day.date >= previousStart && day.date <= previousEnd),
            "confirmedSales",
          )
        : null;
    if (period === "today") previousSales = summary.todayPreviousSales;
    const previousLabel =
      period === "today"
        ? "Vs yesterday, same time"
        : period === "yesterday"
          ? "Vs previous day"
          : `Vs previous ${duration} days`;
    return {
      rangeStart: start,
      rangeEnd: end,
      clipped,
      confirmedSales: sum(days, "confirmedSales"),
      paidTickets: sum(days, "paidTickets"),
      complimentaryTickets: sum(days, "complimentaryTickets"),
      approvedOrders: sum(days, "approvedOrders"),
      channels: groupRows(days, "channels", "label").sort((a,b) => channelOrder.indexOf(a.label) - channelOrder.indexOf(b.label)),
      categories: groupRows(days, "categories", "id"),
      verifiers: groupRows(days, "verifiers", "name").sort(
        (a, b) => b.sales - a.sales || a.name.localeCompare(b.name),
      ),
      operators: groupRows(days, "operators", "name").sort(
        (a, b) => b.sales - a.sales || a.name.localeCompare(b.name),
      ),
      trend,
      trendUnit: hourPoints ? "hour" : "day",
      trendLabel: period === "overall" ? "Last 30 days" : periodLabels[period],
      previousSales,
      previousLabel,
    };
  }

  function cell(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    if (tag === "th") element.scope = "row";
    return element;
  }

  function showMessage(message) {
    $("status-message").textContent = message;
    $("status-message").hidden = !message;
  }

  function renderInventory() {
    const { capacity, remainingSeats } = summary.inventory;
    donut("inventory-chart", "inventory-legend", [
      { label: "Sold or reserved", value: capacity - remainingSeats },
      { label: "Remaining", value: remainingSeats },
    ], ["#2563a8", "#82909e"], number.format(capacity), "Total tickets", false);
    const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
    const countWithShare = (count, capacity) =>
      capacity > 0 ? `${number.format(count)} (${percent.format(count / capacity)})` : number.format(count);
    const labels = new Map(summary.days.at(-1).categories.map(({ id, label }) => [id, label]));
    const fragment = document.createDocumentFragment();
    for (const stock of summary.inventory.categories) {
      const remaining = stock.remainingSeats;
      const sold = stock.capacity - remaining;
      const scale = Math.max(1, stock.capacity);
      const row = cell("li", "", "inventory-row");
      const heading = cell("div", "", "inventory-row-heading");
      heading.append(
        cell("strong", stock.id === "cat_pos_200" ? "STUDENT PASS 200" : labels.get(stock.id) || stock.id),
      );
      const bar = svgElement("svg", {
        class: "inventory-bar",
        viewBox: "0 0 1000 12",
        preserveAspectRatio: "none",
        "aria-hidden": "true",
      });
      const figures = cell("div", "", "inventory-figures");
      let offset = 0;
      for (const [key, label, count] of [
        ["sold", "sold or reserved", sold],
        ["remaining", "remaining", remaining],
      ]) {
        const width = (count / scale) * 1000;
        if (count) bar.append(svgElement("rect", { x: offset, width, height: 12, class: `inventory-fill-${key}` }));
        offset += width;
        const figure = cell("span", "", `inventory-figure inventory-figure-${key}`);
        figure.append(cell("strong", countWithShare(count, stock.capacity)), cell("span", label));
        figures.append(figure);
      }
      row.append(heading, bar, figures);
      if (remaining === 0 && stock.capacity > 0) row.append(cell("span", "None available", "inventory-note"));
      fragment.append(row);
    }
    $("inventory-rows").replaceChildren(fragment);
  }

  function renderPeople(prefix, people, emptyText) {
    const rows = document.createDocumentFragment();
    const totalSales = sum(people, "sales");
    for (const item of people) {
      const row = document.createElement("tr");
      row.append(
        cell("th", item.name),
        cell("td", number.format(item.approvedOrders), "number"),
        cell("td", number.format(item.paidTickets + (item.complimentaryTickets || 0)), "number"),
        cell("td", money.format(item.sales), "number"),
        cell("td", totalSales ? `${((item.sales / totalSales) * 100).toFixed(1)}%` : "—", "number"),
      );
      rows.append(row);
    }
    if (!people.length) {
      const row = document.createElement("tr"),
        message = cell("td", emptyText, "empty-cell");
      message.colSpan = 5;
      row.append(message);
      rows.append(row);
    }
    $(`${prefix}-rows`).replaceChildren(rows);
    $(`${prefix}-orders`).textContent = number.format(sum(people, "approvedOrders"));
    $(`${prefix}-tickets`).textContent = number.format(sum(people, "paidTickets") + sum(people, "complimentaryTickets"));
    $(`${prefix}-sales`).textContent = money.format(totalSales);
    $(`${prefix}-share`).textContent = totalSales ? "100%" : "—";
  }

  function renderCategorySales(view, dateLabel) {
    const rows = document.createDocumentFragment();
    for (const item of view.categories) {
      const row = document.createElement("tr");
      row.append(
        cell("th", item.label),
        cell("td", number.format(item.paidTickets), "number"),
        cell("td", number.format(item.complimentaryTickets), "number"),
        cell("td", view.paidTickets ? `${((item.paidTickets / view.paidTickets) * 100).toFixed(1)}%` : "—", "number"),
      );
      rows.append(row);
    }
    $("category-sales-rows").replaceChildren(rows);
    $("category-sales-period").textContent = dateLabel;
    $("category-sales-paid").textContent = number.format(view.paidTickets);
    $("category-sales-complimentary").textContent = number.format(view.complimentaryTickets);
    $("category-sales-share").textContent = view.paidTickets ? "100%" : "—";
  }

  function svgElement(tag, attributes, text) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes || {}))
      element.setAttribute(name, String(value));
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function donut(chartId, legendId, rows, colors, center, caption, isMoney) {
    const chart = $(chartId);
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const fragment = document.createDocumentFragment();
    fragment.append(
      svgElement("circle", {
        cx: 90,
        cy: 90,
        r: 65,
        fill: "none",
        stroke: "#edf1ee",
        "stroke-width": 22,
      }),
    );
    let offset = 0;
    for (const [index, row] of rows.entries()) {
      const percent = total ? (row.value / total) * 100 : 0;
      if (percent > 0) {
        const gap =
          rows.filter((item) => item.value > 0).length > 1 ? Math.min(0.8, percent / 8) : 0;
        const slice = svgElement("circle", {
          cx: 90,
          cy: 90,
          r: 65,
          fill: "none",
          stroke: colors[index % colors.length],
          "stroke-width": 22,
          pathLength: 100,
          "stroke-dasharray": `${percent - gap} ${100 - percent + gap}`,
          "stroke-dashoffset": -offset,
          transform: "rotate(-90 90 90)",
        });
        slice.append(
          svgElement(
            "title",
            {},
            `${row.label}: ${isMoney ? "LKR " : ""}${money.format(row.value)} (${percent.toFixed(1)}%)`,
          ),
        );
        fragment.append(slice);
      }
      offset += percent;
    }
    fragment.append(
      svgElement(
        "text",
        { x: 90, y: 89, "text-anchor": "middle", class: "donut-center-value" },
        center,
      ),
    );
    fragment.append(
      svgElement(
        "text",
        { x: 90, y: 108, "text-anchor": "middle", class: "donut-center-label" },
        caption,
      ),
    );
    chart.replaceChildren(fragment);
    chart.setAttribute(
      "aria-label",
      rows
        .map((row) => `${row.label}: ${isMoney ? "LKR " : ""}${money.format(row.value)}`)
        .join("; "),
    );

    const legend = document.createDocumentFragment();
    for (const [index, row] of rows.entries()) {
      const item = document.createElement("li");
      item.className = "legend-row";
      const name = document.createElement("span");
      name.className = "legend-name";
      const swatch = svgElement("svg", {
        viewBox: "0 0 6 6",
        width: 6,
        height: 6,
        class: "legend-swatch",
        "aria-hidden": "true",
      });
      swatch.append(
        svgElement("circle", { cx: 3, cy: 3, r: 3, fill: colors[index % colors.length] }),
      );
      name.append(swatch, document.createTextNode(row.label));
      const figures = document.createElement("span");
      figures.className = "legend-figures";
      figures.append(
        cell("span", money.format(row.value), "legend-value"),
        cell("span", `${total ? ((row.value / total) * 100).toFixed(1) : "0"}%`, "legend-percent"),
      );
      item.append(name, figures);
      legend.append(item);
    }
    $(legendId).replaceChildren(legend);
  }

  function salesTrend(points) {
    const chart = $("trend-chart");
    const chartWidth = Math.max(280, $("trend-scroll").clientWidth, points.length * 64 + 44);
    const chartHeight = 220;
    chart.setAttribute("width", chartWidth);
    chart.setAttribute("viewBox", `0 0 ${chartWidth} ${chartHeight}`);
    const value = point => chartMeasure === "sales" ? point.sales : sum(point.channels, "paidTickets") + sum(point.channels, "complimentaryTickets");
    const fragment = document.createDocumentFragment();
    const max = Math.max(...points.map(value), 1);
    const scale = Math.pow(10, Math.floor(Math.log10(max)));
    const ceiling = Math.ceil(max / scale) * scale;
    const left = 35,
      width = chartWidth - 44,
      top = 30,
      height = chartHeight - 62,
      baseline = top + height;
    for (const fraction of [0, 0.5, 1]) {
      const y = baseline - fraction * height;
      fragment.append(
        svgElement("line", { x1: left, x2: left + width, y1: y, y2: y, class: "trend-gridline" }),
      );
      fragment.append(
        svgElement(
          "text",
          { x: left - 6, y: y + 3, "text-anchor": "end", class: "trend-axis" },
          compact.format(ceiling * fraction),
        ),
      );
    }
    const step = width / points.length;
    for (const [index, point] of points.entries()) {
      const barHeight = Math.max(0, (value(point) / ceiling) * height);
      const x = left + index * step + step * 0.21;
      const group = svgElement("g", {
        class: "trend-point",
        "data-index": index,
        tabindex: 0,
        role: "button",
        "aria-pressed": "false",
        "aria-label": `${point.detailLabel}: ${chartMeasure === "sales" ? "LKR " : ""}${money.format(value(point))}${chartMeasure === "tickets" ? " tickets" : ""}. Show details.`,
      });
      group.append(
        svgElement("title", {}, `${point.detailLabel}: ${money.format(value(point))} ${chartMeasure === "sales" ? "LKR" : "tickets"}`),
        svgElement("rect", {
          x: left + index * step + 2,
          y: 12,
          width: step - 4,
          height: baseline + 17,
          rx: 4,
          class: "trend-hit",
        }),
        svgElement(
          "text",
          {
            x: left + index * step + step / 2,
            y: baseline - barHeight - 9,
            "text-anchor": "middle",
            class: "trend-value",
          },
          compact.format(value(point)),
        ),
        svgElement(
          "text",
          {
            x: left + index * step + step / 2,
            y: baseline + 19,
            "text-anchor": "middle",
            class: "trend-date",
          },
          point.label,
        ),
      );
      let stacked = 0;
      for (const [channelIndex, label] of channelOrder.entries()) {
        const row = point.channels.find(item => item.label === label);
        const amount = chartMeasure === "sales" ? row.sales : row.paidTickets + (row.complimentaryTickets || 0);
        const segmentHeight = amount / ceiling * height;
        if (amount > 0) group.append(svgElement("rect", {
          x, y: baseline - (stacked + amount) / ceiling * height,
          width: step * 0.58, height: segmentHeight, fill: channelColors[channelIndex],
          class: "trend-segment", "pointer-events": "none",
        }));
        stacked += amount;
      }
      fragment.append(group);
    }
    chart.replaceChildren(fragment);
    chart.setAttribute(
      "aria-label",
      "Stacked channel totals. Select a bar for the channel breakdown.",
    );
    selectBar(selectedBar === null ? points.length - 1 : Math.min(selectedBar, points.length - 1));
  }

  function selectBar(index) {
    if (!activeView || !activeView.trend[index]) return;
    selectedBar = index;
    for (const bar of $("trend-chart").querySelectorAll(".trend-point")) {
      bar.setAttribute("aria-pressed", String(Number(bar.getAttribute("data-index")) === index));
    }
    const point = activeView.trend[index];
    const details = [
      cell("span", point.detailLabel, "trend-detail-date"),
      cell("strong", `LKR ${money.format(point.sales)}`),
    ];
    if (point.paidTickets !== undefined)
      details.push(
        cell(
          "span",
          `${number.format(point.paidTickets + (point.complimentaryTickets || 0))} tickets · ${number.format(point.approvedOrders)} approved orders`,
        ),
      );
    for (const [index, label] of channelOrder.entries()) {
      const row = point.channels.find(item => item.label === label);
      const item = cell("span", label + ": " + (chartMeasure === "sales" ? "LKR " + money.format(row.sales) : number.format(row.paidTickets + (row.complimentaryTickets || 0))), "trend-channel-detail");
      item.style.setProperty("--channel-color", channelColors[index]);
      details.push(item);
    }
    $("trend-detail").replaceChildren(...details);
  }

  function render() {
    if (!summary) return;
    const view = getView();
    activeView = view;
    const currentReport = summary.reportDate === localDate();
    const select = $("period-select");
    select.value = period;
    select.querySelector('[value="today"]').textContent = currentReport ? "Today" : "Report date";
    select.querySelector('[value="yesterday"]').textContent = currentReport
      ? "Yesterday"
      : "Previous day";
    $("custom-range").hidden = period !== "custom";
    $("exact-date-field").hidden = period === "overall" || period === "custom";
    $("sales-value").textContent = money.format(view.confirmedSales);
    $("paid-value").textContent = number.format(view.paidTickets + view.complimentaryTickets);
    $("remaining-value").textContent = number.format(summary.inventory.remainingSeats);
    $("remaining-note").textContent =
      `Of ${number.format(summary.inventory.capacity)} tickets`;
    $("pending-value").textContent = number.format(summary.awaitingReview);
    $("sales-note").textContent = "Approved online and counter sales";
    $("orders-value").textContent = number.format(view.approvedOrders);
    $("trend-total").textContent = money.format(sum(view.trend, "sales"));
    $("trend-total-note").textContent =
      period === "overall" ? "Last 30 days · sales shown in chart" : "Sales shown in the chart";
    const peak = view.trend.reduce(
      (best, point) => (!best || point.sales > best.sales ? point : best),
      null,
    );
    $("peak-label").textContent = view.trendUnit === "hour" ? "Best hour" : "Best day";
    $("peak-value").textContent = peak && peak.sales ? money.format(peak.sales) : "—";
    $("peak-note").textContent =
      peak && peak.sales ? peak.detailLabel : "No confirmed sales in this range";
    const comparison = $("comparison-value");
    comparison.classList.remove("comparison-up", "comparison-down");
    if (period === "overall") {
      const online = view.channels.find((item) => item.label === "Online");
      $("comparison-label").textContent = "Online share";
      comparison.textContent =
        view.confirmedSales && online
          ? `${((online.sales / view.confirmedSales) * 100).toFixed(1)}%`
          : "—";
      $("comparison-note").textContent = "Share of confirmed sales";
    } else {
      $("comparison-label").textContent = "Sales change";
      const change = view.previousSales
        ? ((view.confirmedSales - view.previousSales) / view.previousSales) * 100
        : null;
      comparison.textContent =
        view.previousSales === null
          ? "—"
          : change === null
            ? view.confirmedSales
              ? "New sales"
              : "0.0%"
            : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`;
      if (change !== null && change !== 0)
        comparison.classList.add(change > 0 ? "comparison-up" : "comparison-down");
      $("comparison-note").textContent =
        view.previousSales === null
          ? "No earlier figures available"
          : view.previousLabel;
    }
    const from = formatDay(view.rangeStart);
    const until = formatDay(view.rangeEnd);
    const dateLabel = view.rangeStart === view.rangeEnd ? from : `${from} – ${until}`;
    $("period-context").textContent = dateLabel;
    renderCategorySales(view, dateLabel);

    const channelFragment = document.createDocumentFragment();
    for (const item of view.channels) {
      const row = document.createElement("tr");
      const heading = cell("th", "");
      const label = document.createElement("span");
      label.className = "channel-label";
      const dot = document.createElement("span");
      dot.className = "channel-dot";
      dot.style.backgroundColor = channelColors[channelOrder.indexOf(item.label)];
      dot.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = item.label;
      label.append(dot, name);
      heading.append(label);
      row.append(
        heading,
        cell("td", number.format(item.paidTickets + (item.complimentaryTickets || 0)), "number"),
        cell("td", money.format(item.sales), "number"),
      );
      channelFragment.append(row);
    }
    $("channel-rows").replaceChildren(channelFragment);
    donut(
      "channel-chart",
      "channel-legend",
      view.channels.map((item) => ({ label: item.label, value: item.sales })),
      channelColors,
      compact.format(view.confirmedSales),
      "LKR sales",
      true,
    );
    renderInventory();
    $("trend-title").textContent = chartMeasure === "sales" ? "Sales by channel" : "Tickets by channel";
    salesTrend(view.trend);
    $("trend-period").textContent =
      ["today", "yesterday"].includes(period) && !currentReport ? from : view.trendLabel;
    $("trend-note").textContent =
      chartMeasure === "tickets" ? "Tickets issued across all four channels." : "Complimentary tickets have no sales value.";
    $("channel-total-tickets").textContent = number.format(view.paidTickets + sum(view.channels, "complimentaryTickets"));
    $("channel-total-sales").textContent = money.format(view.confirmedSales);

    renderPeople("verifier", view.verifiers, "No approved online sales in this range");
    renderPeople("operator", view.operators, "No POS tickets in this range");

    const formattedDate = new Intl.DateTimeFormat("en-LK", {
      timeZone: "Asia/Colombo",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(summary.generatedAt));
    $("updated-at").textContent =
      `Updated · ${formattedDate}`;
    $("verifier-note").textContent = "Approved online sales.";
    $("operator-note").textContent = "POS cash, card and complimentary tickets.";
    $("report-note").textContent = "";
    $("chart-tickets").setAttribute("aria-pressed", String(chartMeasure === "tickets"));
    $("chart-sales").setAttribute("aria-pressed", String(chartMeasure === "sales"));
    const messages = [];
    if (loadFailed) messages.push("Could not refresh. Showing the last loaded summary.");
    if (!currentReport)
      messages.push(
        `Figures through ${formatDay(summary.reportDate)}.`,
      );
    if (summary.complete !== true) messages.push("Some figures are incomplete.");
    if (view.clipped)
      messages.push(`Figures available from ${formatDay(summary.days[0].date)}.`);
    showMessage(messages.join(" "));
    $("metrics").setAttribute("aria-busy", "false");
  }

  async function load(options = {}) {
    const button = $("refresh-button");
    // A successful unlock must start a fresh read even if an older read is still pending.
    const revision = ++accessRevision;
    activeLoadController?.abort();
    const controller = new AbortController();
    activeLoadController = controller;
    const previousSummary = summary;
    button.disabled = true;
    button.classList.add("is-loading");
    button.setAttribute("aria-busy", "true");
    if (!summary) showOpening();
    try {
      const response = await requestPortalJSON("/summary.json", {}, controller);
      if (revision !== accessRevision) return;
      if (response.status === 401) {
        showGate(options.afterUnlock ? "Sign-in did not complete. Please enter your PIN again." : "Enter your PIN to view the sales summary.", true);
        return;
      }
      if (!response.ok) throw new Error("Summary unavailable");
      const result = readSummary(response.data);
      if (revision !== accessRevision) return;
      summary = result;
      loadFailed = false;
      const earliest = summary.days[0].date,
        latest = summary.reportDate;
      $("period-select").querySelector('[value="yesterday"]').disabled = summary.days.length < 2;
      if (period === "yesterday" && summary.days.length < 2) period = "overall";
      for (const id of ["range-start", "range-end", "exact-date"]) {
        $(id).min = earliest;
        $(id).max = latest;
      }
      if (!customRange || customRange.start < earliest || customRange.end > latest) {
        customRange = {
          start: shiftDate(latest, -6) < earliest ? earliest : shiftDate(latest, -6),
          end: latest,
        };
      }
      exactDate = exactDate && exactDate >= earliest && exactDate <= latest ? exactDate : latest;
      $("exact-date").value = exactDate;
      $("range-start").value = customRange.start;
      $("range-end").value = customRange.end;
      $("range-help").textContent =
        `Available: ${formatDay(earliest)} – ${formatDay(latest)}`;
      $("range-error").hidden = true;
      selectedBar = null;
      $("pin-gate").hidden = true;
      $("pin-gate").setAttribute("aria-busy", "false");
      $("gate-loading").hidden = true;
      $("sales-page").hidden = false;
      $("logout-button").hidden = false;
      $("sample-badge").hidden = summary.sample !== true;
      render();
    } catch {
      if (revision !== accessRevision) return;
      summary = previousSummary;
      loadFailed = true;
      if (summary) render();
      else {
        showGate("The summary could not be opened. Try again.");
        showMessage("Sales summary unavailable. Select Refresh to try again.");
        $("updated-at").textContent = "Summary unavailable";
        for (const id of ["channel-rows", "verifier-rows", "operator-rows"]) {
          const row = document.createElement("tr");
          const message = cell("td", "Summary unavailable", "empty-cell");
          message.colSpan = ["verifier-rows", "operator-rows"].includes(id) ? 5 : 3;
          row.append(message);
          $(id).replaceChildren(row);
        }
        $("metrics").setAttribute("aria-busy", "false");
      }
    } finally {
      if (revision === accessRevision) {
        activeLoadController = null;
        button.disabled = false;
        button.classList.remove("is-loading");
        button.removeAttribute("aria-busy");
      }
    }
  }

  $("pin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("unlock-button");
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = "Opening…";
    ++accessRevision;
    activeLoadController?.abort();
    activeLoadController = null;
    showOpening("Checking your PIN…");
    const controller = new AbortController();
    try {
      const response = await requestPortalJSON("/api/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: $("portal-pin").value }),
      }, controller);
      $("portal-pin").value = "";
      if (!response.ok) {
        showGate("Enter your PIN to view the sales summary.", true);
        $("pin-error").textContent =
          response.status === 401
            ? "Incorrect PIN. Try again."
            : "Could not open the summary. Try again.";
        $("pin-error").hidden = false;
        $("portal-pin").focus();
        return;
      }
      if (response.data?.ok !== true) throw new Error("Sign-in unavailable");
      await load({ afterUnlock: true });
    } catch {
      showGate("Enter your PIN to view the sales summary.", true);
      $("pin-error").textContent = "Could not open the summary. Try again.";
      $("pin-error").hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = "Open summary";
      if (!activeLoadController) {
        $("refresh-button").disabled = false;
        $("refresh-button").classList.remove("is-loading");
        $("refresh-button").removeAttribute("aria-busy");
      }
    }
  });

  $("logout-button").addEventListener("click", async () => {
    const button = $("logout-button");
    if (button.disabled) return;
    button.disabled = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Sign out unavailable");
      accessRevision++;
      // Reload removes the previously loaded report from the page and memory.
      window.location.reload();
    } catch {
      showMessage("Could not sign out. Try again.");
      button.disabled = false;
    } finally {
      clearTimeout(timeout);
    }
  });
  $("gate-retry").addEventListener("click", load);

  $("period-select").addEventListener("change", (event) => {
    if (!periods.includes(event.target.value)) return;
    if (!summary) return;
    period = event.target.value;
    selectedBar = null;
    $("range-error").hidden = true;
    $("trend-scroll").scrollLeft = 0;
    render();
  });
  $("custom-range").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!summary) return;
    const start = $("range-start").value,
      end = $("range-end").value;
    const error = $("range-error");
    if (
      !validDate(start) ||
      !validDate(end) ||
      start > end ||
      start < summary.days[0].date ||
      end > summary.reportDate
    ) {
      error.textContent =
        "Choose a start date on or before the end date, within the available dates.";
      error.hidden = false;
      return;
    }
    error.hidden = true;
    customRange = { start, end };
    period = "custom";
    selectedBar = null;
    $("trend-scroll").scrollLeft = 0;
    render();
  });
  function handleBar(event) {
    const target = event.target.closest("[data-index]");
    if (!target || (event.type === "keydown" && !["Enter", " "].includes(event.key))) return;
    if (event.type === "keydown") event.preventDefault();
    selectBar(Number(target.getAttribute("data-index")));
  }
  $("exact-date").addEventListener("change", event => {
    const date = event.target.value;
    if (!summary || !validDate(date) || date < summary.days[0].date || date > summary.reportDate) return;
    exactDate = date; period = "date"; selectedBar = null; $("trend-scroll").scrollLeft = 0; render();
  });
  for (const measure of ["tickets", "sales"]) $("chart-" + measure).addEventListener("click", () => {
    chartMeasure = measure; render();
  });
  $("trend-legend").replaceChildren(...channelOrder.map((label, index) => {
    const item = cell("li", label); item.style.setProperty("--channel-color", channelColors[index]); return item;
  }));
  $("trend-chart").addEventListener("click", handleBar);
  $("trend-chart").addEventListener("keydown", handleBar);
  $("refresh-button").addEventListener("click", load);
  window.addEventListener("resize", () => {
    if (activeView) salesTrend(activeView.trend);
  });
  load();
})();

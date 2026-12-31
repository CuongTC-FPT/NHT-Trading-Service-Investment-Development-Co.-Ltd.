(function (root) {
  "use strict";

  // A range that starts and ends inside one styled span omits that span from
  // cloneContents(). Rewrap the shared ancestors so a page break keeps its style.
  function textSlicer(node) {
    const doc = node.ownerDocument;
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const runs = [];
    let position = 0;
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.length) continue;
      runs.push({ text, start: position, end: position + text.length });
      position += text.length;
    }
    return (start, end) => {
      const first = runs.find(run => run.end > start);
      const last = runs.find(run => run.end >= end);
      const range = doc.createRange();
      range.setStart(first.text, start - first.start);
      range.setEnd(last.text, end - last.start);
      let contents = range.cloneContents();
      let parent = range.commonAncestorContainer;
      if (parent.nodeType === Node.TEXT_NODE) parent = parent.parentNode;
      while (parent !== node) {
        const wrapper = parent.cloneNode(false);
        wrapper.append(contents);
        contents = wrapper;
        parent = parent.parentNode;
      }
      return contents;
    };
  }

  const mount = (host) => {
    // Keep the original nodes so resizing never paginates already split text.
    const originals = Array.from(host.children).flatMap((node) =>
      node.classList.contains("legal-document-detail__content")
        ? Array.from(node.childNodes)
        : [node]);
    const document = host.ownerDocument;
    let frame;
    let disposed = false;
    let previousWidth;
    const schedule = () => {
      if (disposed) return;
      root.cancelAnimationFrame(frame);
      frame = root.requestAnimationFrame(paginate);
    };

    // Read image dimensions before laying out pages, including lazy inline images.
    originals.forEach((node) => {
      const images = node.nodeType === 1
        ? [...(node.matches("img") ? [node] : []), ...node.querySelectorAll("img")]
        : [];
      images.forEach((image) => {
        image.loading = "eager";
        if (image.complete) return;
        image.addEventListener("load", schedule, { once: true });
        image.addEventListener("error", schedule, { once: true });
      });
    });

    function paginate() {
      if (!host.isConnected || !host.clientWidth) return;
      host.replaceChildren();
      host.classList.add("legal-a4-pages");
      const pages = [];
      let body;
      const addPage = () => {
        const sheet = document.createElement("div");
        sheet.className = "legal-a4-sheet";
        const page = document.createElement("section");
        page.className = "legal-a4-page";
        const watermark = document.createElement("img");
        watermark.className = "legal-a4-page__watermark";
        watermark.src = "/picture/logo-transparent.webp";
        watermark.alt = "";
        watermark.setAttribute("aria-hidden", "true");
        watermark.draggable = false;
        body = document.createElement("div");
        body.className = "legal-a4-page__body legal-document-detail__content";
        const footer = document.createElement("p");
        footer.className = "legal-a4-page__number";
        page.append(watermark, body, footer);
        sheet.append(page);
        host.append(sheet);
        // Measure at real A4 size; only scale the preview on smaller screens.
        // The same article therefore has the same page breaks on every device.
        page.style.transform = `scale(${sheet.clientWidth / parseFloat(root.getComputedStyle(page).width)})`;
        body.style.setProperty("--legal-a4-body-height", `${body.clientHeight}px`);
        pages.push(page);
      };
      const fits = () => body.scrollHeight <= body.clientHeight;
      addPage();

      for (const original of originals) {
        if (original.nodeType === 3 && !original.textContent.trim()) continue;
        const node = original.cloneNode(true);
        body.append(node);
        if (fits()) continue;
        node.remove();

        // Images move intact to the next page and are bounded by the paper height.
        if (node.nodeType !== 1 || !node.textContent || node.querySelector("img") || node.matches("img")) {
          if (body.childNodes.length) addPage();
          body.append(node);
          continue;
        }

        // Split long text at word boundaries, using measured browser layout.
        let tokens = node.textContent.match(/\S+\s*|\s+/gu) || [];
        const slice = textSlicer(node);
        let offset = 0;
        while (tokens.length) {
          const fragment = node.cloneNode(false);
          if (offset && fragment.hasAttribute("data-marker")) fragment.dataset.marker = "";
          body.append(fragment);
          let low = 0;
          let high = tokens.length;
          while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            fragment.replaceChildren(slice(offset, offset + tokens.slice(0, middle).join("").length));
            if (fits()) low = middle;
            else high = middle - 1;
          }
          if (!low) {
            fragment.remove();
            if (body.childNodes.length) {
              addPage();
              continue;
            }
            // A single uninterrupted string may exceed an entire page.
            // Array.from preserves surrogate pairs when splitting it further.
            if (Array.from(tokens[0]).length > 1) {
              tokens = [...Array.from(tokens[0]), ...tokens.slice(1)];
              continue;
            }
            low = 1;
            body.append(fragment);
          }
          const end = offset + tokens.splice(0, low).join("").length;
          fragment.replaceChildren(slice(offset, end));
          offset = end;
          if (tokens.length) addPage();
        }
      }

      pages.forEach((page, index) => {
        page.setAttribute("aria-label", `Trang ${index + 1} / ${pages.length}`);
        page.querySelector(".legal-a4-page__number").textContent = `Trang ${index + 1} / ${pages.length}`;
      });
      host.dataset.pageCount = String(pages.length);
      previousWidth = host.clientWidth;
    }

    paginate();
    document.fonts?.ready.then(schedule);
    const observer = new ResizeObserver(() => {
      if (host.clientWidth !== previousWidth) schedule();
    });
    observer.observe(host);
    return () => {
      disposed = true;
      observer.disconnect();
      root.cancelAnimationFrame(frame);
    };
  };

  root.NHTLegalPagination = { mount };
})(window);

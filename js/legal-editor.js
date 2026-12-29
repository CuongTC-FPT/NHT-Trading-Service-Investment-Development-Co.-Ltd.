document.addEventListener("DOMContentLoaded", () => {
  const container = document.getElementById("legalContentEditor");
  if (!container) return;
  const field = document.getElementById("legalContent");
  const toolbar = document.getElementById("legalFormatToolbar");
  const picker = document.getElementById("legalInlineImage");
  const notice = document.getElementById("legalEditorNotice");
  const codec = window.NHTLegalContent;
  const Delta = Quill.import("delta");

  class LegalImage extends Quill.import("blots/embed") {
    static blotName = "legalImage";
    static tagName = "span";
    static className = "legal-inline-image";
    static create(image) {
      const node = super.create();
      if (!codec.validImage(image)) throw new Error("Đường dẫn ảnh không hợp lệ.");
      const img = document.createElement("img");
      img.src = image.url;
      img.alt = image.alt;
      img.draggable = false;
      img.tabIndex = 0;
      img.title = "Chọn ảnh để chỉnh kích thước";
      const frame = document.createElement("span");
      frame.className = "legal-image-frame";
      frame.append(img);
      for (const corner of ["nw", "ne", "sw", "se"]) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.tabIndex = -1;
        handle.dataset.corner = corner;
        handle.title = "Kéo để đổi kích thước ảnh";
        frame.append(handle);
      }
      const controls = document.createElement("span");
      controls.className = "legal-image-sizes";
      controls.setAttribute("role", "group");
      controls.setAttribute("aria-label", "Chiều rộng ảnh so với nội dung");
      for (const width of [25, 50, 75, 100]) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.width = width;
        button.textContent = width + "%";
        controls.append(button);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "legal-remove-image";
      remove.textContent = "Xóa ảnh";
      node.append(frame, controls, remove);
      return node;
    }
    static value(node) {
      const image = node.querySelector("img");
      return { url: image?.getAttribute("src"), alt: image?.alt || "" };
    }
    static formats(node) {
      const width = Number(node.dataset.width);
      return codec.validWidth(width) ? { imageWidth: width } : {};
    }
    format(name, value) {
      if (name !== "imageWidth") return super.format(name, value);
      const node = this.domNode;
      if (codec.validWidth(value)) node.dataset.width = value;
      else delete node.dataset.width;
      previewWidth(node.querySelector(".legal-image-frame"), node.querySelector(".legal-image-sizes"), value);
    }
  }
  Quill.register(LegalImage);
  const { Attributor, Scope } = Quill.import("parchment");
  Quill.register(new Attributor("imageWidth", "data-width", { scope: Scope.INLINE }), true);
  // Quill tracks width as a format for undo. Articles keep it inside the image.
  function imageOp({ url, alt, width }) {
    return new Delta().insert({ legalImage: { url, alt } }, codec.validWidth(width) ? { imageWidth: width } : {});
  }
  for (const [format, values] of [["font", codec.fonts], ["size", codec.sizes]]) {
    const attribute = Quill.import("attributors/style/" + format);
    attribute.whitelist = values;
    Quill.register(attribute, true);
  }
  const icons = Quill.import("ui/icons");
  for (const button of toolbar.querySelectorAll("button[class^='ql-']")) {
    const icon = icons[button.className.slice(3)];
    button.innerHTML = typeof icon === "string" ? icon : icon[button.value];
  }
  document.getElementById("insertLegalImageBtn").insertAdjacentHTML("afterbegin", icons.image);
  const colors = {
    "Đen": "#000000", "Đỏ": "#c00000", "Cam": "#ed7d31", "Vàng": "#ffff00",
    "Xanh lá": "#008000", "Xanh dương": "#0070c0", "Tím": "#7030a0", "Trắng": "#ffffff",
    "Xám": "#64748b", "Hồng nhạt": "#fecaca", "Cam nhạt": "#fed7aa", "Vàng nhạt": "#fef08a",
    "Xanh lá nhạt": "#bbf7d0", "Xanh da trời": "#bae6fd", "Tím nhạt": "#e9d5ff", "Xám nhạt": "#e2e8f0",
  };
  function closeMenus() {
    for (const button of toolbar.querySelectorAll('[aria-expanded="true"]')) {
      button.setAttribute("aria-expanded", "false");
      document.getElementById(button.getAttribute("aria-controls")).hidden = true;
    }
  }
  const inkButtons = toolbar.querySelectorAll("[data-ink]");
  for (const trigger of inkButtons) {
    const format = trigger.dataset.ink;
    const palette = document.getElementById(trigger.getAttribute("aria-controls"));
    trigger.innerHTML = format === "color" ? icons.color :
      '<svg viewBox="0 0 18 18"><path class="ql-stroke" d="m5 9 8-8 4 4-8 8H5zM5 10l-2 2 2 1 1-1"/><path class="ql-stroke ql-color-label" d="M3 16h12"/></svg>';
    for (const [name, value] of Object.entries({ "Mặc định": "", ...colors })) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.title = name;
      swatch.setAttribute("aria-label", name);
      swatch.value = value;
      if (value) swatch.style.backgroundColor = value;
      else swatch.textContent = "Mặc định";
      swatch.addEventListener("click", () => {
        closeMenus();
        quill.focus({ preventScroll: true });
        quill.format(format, value || false, "user");
        // Changing the typing color at a caret does not emit a text change.
        showInk(trigger, value);
      });
      palette.append(swatch);
    }
    trigger.addEventListener("click", () => {
      const opening = palette.hidden;
      closeMenus();
      if (!opening) return;
      trigger.setAttribute("aria-expanded", "true");
      palette.hidden = false;
      for (const swatch of palette.children) {
        swatch.setAttribute("aria-pressed", String(swatch.value === trigger.value));
      }
      (palette.querySelector('[aria-pressed="true"]') || palette.firstElementChild).focus({ preventScroll: true });
    });
  }
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest(".legal-ink, .legal-picker")) closeMenus();
  });
  toolbar.addEventListener("focusout", event => {
    if (!event.relatedTarget?.closest(".legal-ink, .legal-picker")) closeMenus();
  });
  toolbar.addEventListener("keydown", event => {
    const menu = event.target.closest(".legal-ink, .legal-picker");
    if (event.key !== "Escape" || !menu) return;
    closeMenus();
    menu.querySelector("[aria-expanded]").focus();
  });
  const inlineFormats = ["font", "size", "bold", "italic", "underline", "strike", "script", "color", "background"];
  function clearFormatting() {
    const range = this.quill.getSelection();
    if (!range) return;
    if (range.length) {
      const reset = Object.fromEntries(inlineFormats.map(key => [key, false]));
      this.quill.formatText(range, reset, "user");
    } else {
      inlineFormats.forEach(key => this.quill.format(key, false, "user"));
    }
    this.quill.formatLine(range, { align: false, list: false }, "user");
  }
  const quill = new Quill(container, {
    placeholder: "Viết hoặc dán nội dung từ Word tại đây…",
    formats: [...inlineFormats, "align", "list", "legalImage", "imageWidth"],
    modules: {
      keyboard: { bindings: {
        softBreak: {
          key: "Enter", shiftKey: true,
          handler(range) {
            // A Unicode line separator keeps the text in the same Quill paragraph.
            this.quill.updateContents(new Delta().retain(range.index).delete(range.length).insert("\u2028"), "user");
            this.quill.setSelection(range.index + 1, 0, "silent");
          },
        },
      } },
      toolbar: { container: toolbar, handlers: { clean: clearFormatting } },
      uploader: false,
      history: { userOnly: true },
    },
  });
  const editor = quill.root;
  function setupPicker(picker) {
    const kind = picker.dataset.format;
    const isList = kind === "number" || kind === "bullet";
    const format = isList ? "list" : kind;
    const trigger = picker.querySelector("button");
    const label = trigger.querySelector("span");
    const menu = picker.querySelector('[role="listbox"]');
    const isFont = format === "font";
    const values = { font: codec.fonts, size: codec.sizes, number: codec.numbers, bullet: Object.keys(codec.bullets) }[kind];
    if (isList) trigger.innerHTML = icons.list[kind === "number" ? "ordered" : "bullet"];
    const options = ["", ...values].map(value => {
      const option = document.createElement("div");
      option.setAttribute("role", "option");
      option.tabIndex = -1;
      option.dataset.value = value;
      if (isList && value) {
        const sample = [1, 2, 3].map(n => codec.marker(value, n));
        option.title = kind === "number" ? sample.join("  ") : sample[0];
        option.setAttribute("aria-label", option.title);
        for (const mark of kind === "number" ? sample : sample.slice(0, 1)) {
          const row = document.createElement("span");
          row.textContent = mark;
          option.append(row);
        }
      } else if (isList) option.textContent = "Bỏ";
      else option.textContent = value ? value.replace(/pt$/, " pt") : isFont ? "Phông mặc định" : "Tự động";
      if (isFont && value) option.style.fontFamily = value;
      option.addEventListener("click", () => {
        closeMenus();
        quill.focus({ preventScroll: true });
        if (isList) quill.formatLine(quill.getSelection(), "list", value || false, "user");
        else quill.format(format, value || false, "user");
      });
      menu.append(option);
      return option;
    });
    function open() {
      closeMenus();
      trigger.setAttribute("aria-expanded", "true");
      menu.hidden = false;
      const selected = menu.querySelector('[aria-selected="true"]');
      selected.focus({ preventScroll: true });
      selected.scrollIntoView({ block: "nearest" });
    }
    trigger.addEventListener("click", () => menu.hidden ? open() : closeMenus());
    picker.addEventListener("keydown", event => {
      const index = options.indexOf(event.target);
      const columns = kind === "number" ? 3 : kind === "bullet" ? 4 : 1;
      const steps = { ArrowDown: columns, ArrowUp: -columns };
      if (isList) Object.assign(steps, { ArrowLeft: -1, ArrowRight: 1 });
      if (steps[event.key]) {
        event.preventDefault();
        if (menu.hidden) return open();
        const next = index + steps[event.key];
        options[Math.max(0, Math.min(next, options.length - 1))].focus();
      } else if (index >= 0 && ["Home", "End", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        if (event.key === "Home") options[0].focus();
        else if (event.key === "End") options.at(-1).focus();
        else event.target.click();
      }
    });
    return formats => {
      const selected = options.find(option => option.dataset.value === formats[format]) || options[0];
      if (isList) trigger.classList.toggle("ql-active", selected !== options[0]);
      else {
        label.textContent = !isFont && selected === options[0] ? "12 pt" : selected.textContent;
        trigger.setAttribute("aria-label", menu.getAttribute("aria-label") + ", " + label.textContent);
      }
      for (const option of options) option.setAttribute("aria-selected", String(option === selected));
    };
  }
  const pickers = [...toolbar.querySelectorAll(".legal-picker")].map(setupPicker);
  function showInk(button, value) {
    button.value = typeof value === "string" ? value.toLowerCase() : "";
    button.style.setProperty("--ink", button.value);
  }
  function updateToolbar(formats) {
    pickers.forEach(update => update(formats));
    for (const button of inkButtons) showInk(button, formats[button.dataset.ink]);
  }
  quill.on("editor-change", () => {
    const range = quill.getSelection();
    if (range) updateToolbar(quill.getFormat(range));
  });
  editor.id = "legalEditorInput";
  document.getElementById("legalContentLabel").htmlFor = editor.id;
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-multiline", "true");
  editor.setAttribute("aria-labelledby", "legalContentLabel");
  editor.setAttribute("aria-describedby", "legalContentHelp legalEditorNotice");
  let uploading = false;
  function setEnabled(enabled) {
    closeMenus();
    quill.enable(enabled);
    toolbar.disabled = !enabled;
  }
  function getValue() { return field.value; }
  const counter = document.getElementById("legalCharacterCount");
  function updateCount() {
    const length = quill.getLength() - 1;
    counter.textContent = length.toLocaleString("vi-VN") + " / 30.000 ký tự";
    counter.classList.toggle("is-over", length > 30000);
  }
  function sync() {
    updateCount();
    const ops = quill.getContents().ops.map(op => {
      const width = op.attributes?.imageWidth;
      if (!op.insert.legalImage || !codec.validWidth(width)) return op;
      return { insert: { legalImage: { ...op.insert.legalImage, width } } };
    });
    const hasContent = ops.some(op => typeof op.insert !== "string" || op.insert.trim());
    field.value = hasContent ? codec.encode(ops) : "";
    notice.textContent = quill.getLength() - 1 > 30000 ? "Nội dung vượt quá 30.000 ký tự. Vui lòng rút ngắn trước khi lưu." : "";
  }
  function setValue(value) {
    const ops = codec.readRich(value) || codec.parse(value).map(part => ({
      insert: part.type === "text" ? part.text.replace(/\r\n?/g, "\n") : { legalImage: { url: part.url, alt: part.alt } },
    }));
    quill.setContents(ops.map(op => op.insert.legalImage ? imageOp(op.insert.legalImage).ops[0] : op), "silent");
    quill.history.clear();
    updateCount();
    updateToolbar({});
    field.value = value;
    notice.textContent = "";
  }
  function updateListMarkers() {
    const next = codec.listCounter();
    for (const line of editor.querySelectorAll(":scope > p, :scope > ol > li")) {
      const label = next(line.dataset.list);
      const ui = line.querySelector(":scope > .ql-ui");
      if (ui && ui.dataset.marker !== label) ui.dataset.marker = label;
    }
  }
  quill.on("editor-change", event => {
    if (event === "text-change") updateListMarkers();
  });
  quill.on("text-change", sync);

  // Word can supply a fallback family list and pixel sizes even when the UI uses points.
  quill.clipboard.addMatcher("[style]", (node, delta) => {
    const font = node.style.fontFamily.split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    const family = codec.fonts.find(value => value.toLowerCase() === font);
    const size = node.style.fontSize.match(/^([\d.]+)(pt|px)$/);
    const points = size && Math.round(Number(size[1]) * (size[2] === "px" ? 0.75 : 1)) + "pt";
    const attrs = {};
    if (family) attrs.font = family;
    if (codec.sizes.includes(points)) attrs.size = points;
    if (!Object.keys(attrs).length) return delta;
    return new Delta(delta.ops.map(op => ({ ...op, attributes: { ...attrs, ...op.attributes } })));
  });
  quill.clipboard.addMatcher("img, script, style, .legal-remove-image, .legal-image-sizes", () => new Delta());
  quill.clipboard.addMatcher(".legal-inline-image", node => {
    const image = LegalImage.value(node);
    return codec.validImage(image) ? imageOp({ ...image, width: Number(node.dataset.width) }) : new Delta();
  });

  async function uploadImages(files) {
    if (!quill.isEnabled() || uploading || !files.length) return;
    if (files.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
      notice.textContent = "Chọn ảnh JPG, PNG hoặc WebP, tối đa 5 MB mỗi ảnh.";
      return;
    }
    const range = quill.getSelection(true);
    let index = range.index + range.length;
    uploading = true;
    setEnabled(false);
    const save = document.getElementById("saveLegalDocumentBtn");
    const reset = document.getElementById("resetLegalFormBtn");
    save.disabled = reset.disabled = true;
    try {
      for (const file of files) {
        notice.textContent = `Đang tải ảnh ${file.name || "minh họa"}…`;
        const body = new FormData();
        body.append("image", file);
        const response = await fetch("/api/admin/legal-documents/upload-image", { method: "POST", body });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Không tải được ảnh. Vui lòng thử lại.");
        quill.insertEmbed(index, "legalImage", { url: result.imageUrl, alt: file.name || "Ảnh minh họa" });
        index++;
      }
      notice.textContent = "Chọn ảnh để kéo góc hoặc chọn chiều rộng từ 25% đến 100%.";
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      uploading = false;
      setEnabled(true);
      save.disabled = reset.disabled = false;
      quill.setSelection(index, 0);
      picker.value = "";
    }
  }
  document.getElementById("insertLegalImageBtn").addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => uploadImages([...picker.files]));
  function previewWidth(frame, controls, width) {
    frame.style.width = codec.validWidth(width) ? width + "%" : "";
    for (const button of controls.children) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.width) === width));
    }
  }
  function selectImage(node) {
    const current = editor.querySelector(".legal-inline-image.is-selected");
    if (current !== node) current?.classList.remove("is-selected");
    node?.classList.add("is-selected");
  }
  function resizeImage(node, width) {
    if (!quill.isEnabled() || !editor.contains(node) || !codec.validWidth(width)) return;
    if (width === Number(node.dataset.width)) return;
    // Keep the loaded image, focus and selection in place while resizing.
    const index = quill.getIndex(Quill.find(node));
    quill.history.cutoff();
    quill.formatText(index, 1, "imageWidth", width, "user");
    quill.history.cutoff();
  }
  document.addEventListener("pointerdown", event => {
    if (quill.isEnabled()) selectImage(event.target.closest("#legalEditorInput .legal-inline-image"));
  }, true);
  editor.addEventListener("focusin", event => {
    const image = event.target.closest(".legal-inline-image");
    if (image) selectImage(image);
  });
  editor.addEventListener("keydown", event => {
    if (event.key === "Escape") selectImage(null);
  });
  editor.addEventListener("pointerdown", event => {
    const handle = event.target.closest("[data-corner]");
    if (!handle || !event.isPrimary || event.button !== 0 || !quill.isEnabled()) return;
    event.preventDefault();
    const node = handle.closest(".legal-inline-image");
    const frame = handle.parentElement;
    const controls = node.querySelector(".legal-image-sizes");
    const bounds = frame.getBoundingClientRect();
    const fullWidth = frame.parentElement.getBoundingClientRect().width;
    const direction = handle.dataset.corner.endsWith("e") ? 1 : -1;
    const start = event.clientX;
    let width;
    handle.setPointerCapture(event.pointerId);
    function move(pointer) {
      if (pointer.pointerId !== event.pointerId) return;
      // Both edges move equally because the picture stays centered.
      const pixels = bounds.width + 2 * direction * (pointer.clientX - start);
      width = Math.max(10, Math.min(100, Math.round(100 * pixels / fullWidth)));
      previewWidth(frame, controls, width);
    }
    function finish(pointer) {
      if (pointer.pointerId !== event.pointerId) return;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("lostpointercapture", finish);
      if (pointer.type === "pointerup" && width) resizeImage(node, width);
      else previewWidth(frame, controls, Number(node.dataset.width));
    }
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("lostpointercapture", finish);
  });
  editor.addEventListener("click", event => {
    if (!quill.isEnabled()) return;
    const node = event.target.closest(".legal-inline-image");
    if (event.target.matches("img")) selectImage(node);
    if (event.target.matches("button[data-width]")) resizeImage(node, Number(event.target.dataset.width));
    if (event.target.closest(".legal-remove-image")) {
      const blot = Quill.find(node);
      quill.deleteText(quill.getIndex(blot), 1, "user");
    }
  });
  editor.addEventListener("paste", event => {
    event.preventDefault();
    if (!quill.isEnabled()) return;
    const range = quill.getSelection(true);
    const html = event.clipboardData.getData("text/html");
    const text = event.clipboardData.getData("text/plain");
    const formats = quill.getFormat(range);
    const fragment = quill.clipboard.convert({ html, text }, formats);
    if (fragment.length()) {
      quill.updateContents(new Delta().retain(range.index).delete(range.length).concat(fragment), "user");
      quill.setSelection(range.index + fragment.length(), 0);
    }
    if (event.clipboardData.files.length) uploadImages([...event.clipboardData.files]);
    else if (/<img\b/i.test(html) && !fragment.ops.some(op => op.insert?.legalImage)) {
      notice.textContent = "Dùng Chèn ảnh vào nội dung để thêm ảnh từ Word đúng vị trí.";
    }
  }, true);
  editor.addEventListener("dragover", event => event.preventDefault());
  editor.addEventListener("drop", event => {
    event.preventDefault();
    notice.textContent = "Đặt con trỏ vào vị trí cần chèn rồi chọn Chèn ảnh vào nội dung.";
  });
  window.NHTLegalEditor = { setValue, getValue, setEnabled, isUploading: () => uploading };
  setValue(field.value);
});

export type VidsUploadInPageResult = {
  ok: boolean;
  submitted?: boolean;
  reason?: string;
  href: string;
  previewLoaded?: boolean;
  previewWidth?: number;
  previewHeight?: number;
  removalControlPresent?: boolean;
};

/**
 * Exact-byte file-input upload. This function is self-contained because Chrome
 * serializes it into the verified Vids document with scripting.executeScript.
 * It never reads provider settings, prompt content, or any unrelated editor.
 */
export async function uploadVidsReferenceInPage(input: {
  base64: string;
  mimeType: "image/png" | "image/jpeg";
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  timeoutMs: number;
}): Promise<VidsUploadInPageResult> {
  const href = location.href;
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return element.isConnected && rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const name = (element: Element) => {
    const aria = element.getAttribute("aria-label")?.trim();
    if (aria) return aria;
    const labelled = element.getAttribute("aria-labelledby")?.trim();
    if (labelled) return labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim();
    return element.getAttribute("title")?.trim() ?? element.textContent?.trim().replace(/\s+/g, " ") ?? "";
  };
  const activeAnimatePanel = (): { panel?: HTMLElement; reason?: string } => {
    if (location.href !== href) return { reason: "vids_document_changed_during_upload" };
    const currentSidebars = [...document.querySelectorAll<HTMLElement>("[role='complementary']")].filter(visible).filter((element) => name(element) === "AI video clip");
    if (currentSidebars.length !== 1) return { reason: "ai_sidebar_unavailable_during_upload" };
    const currentTabs = [...currentSidebars[0]!.querySelectorAll<HTMLElement>("[role='tab'][aria-selected='true']")].filter(visible).filter((element) => name(element) === "Animate");
    if (currentTabs.length !== 1) return { reason: "animate_tab_unavailable_during_upload" };
    const currentPanels = [...currentSidebars[0]!.querySelectorAll<HTMLElement>("[role='tabpanel']")].filter(visible).filter((element) => name(element) === "Animate");
    if (currentPanels.length !== 1) return { reason: "animate_panel_unavailable_during_upload" };
    return { panel: currentPanels[0] };
  };
  const sidebars = [...document.querySelectorAll<HTMLElement>("[role='complementary']")].filter(visible).filter((element) => name(element) === "AI video clip");
  if (sidebars.length !== 1) return { ok: false, reason: sidebars.length ? "ai_sidebar_ambiguous" : "ai_sidebar_missing", href };
  const sidebar = sidebars[0]!;
  const tabs = [...sidebar.querySelectorAll<HTMLElement>("[role='tab'][aria-selected='true']")].filter(visible).filter((element) => name(element) === "Animate");
  if (tabs.length !== 1) return { ok: false, reason: tabs.length ? "animate_tab_ambiguous" : "animate_tab_not_selected", href };
  const panels = [...sidebar.querySelectorAll<HTMLElement>("[role='tabpanel']")].filter(visible).filter((element) => name(element) === "Animate");
  if (panels.length !== 1) return { ok: false, reason: panels.length ? "animate_panel_ambiguous" : "animate_panel_missing", href };
  let panel = panels[0]!;
  const previews = [...panel.querySelectorAll<HTMLImageElement>("img[alt='Uploaded image preview']")].filter(visible);
  if (previews.length) return { ok: false, reason: previews.length === 1 ? "existing_preview_unbound" : "preview_ambiguous", href };
  let bytes: Uint8Array;
  try {
    const binary = atob(input.base64);
    if (binary.length !== input.byteSize || input.byteSize < 1 || input.byteSize > 12 * 1024 * 1024) return { ok: false, reason: "reference_payload_invalid", href };
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return { ok: false, reason: "reference_payload_invalid", href };
  }
  const signatureOk = input.mimeType === "image/png"
    ? bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!signatureOk) return { ok: false, reason: "reference_format_invalid", href };
  const exactBytes = bytes.slice().buffer as ArrayBuffer;
  try {
    const image = await createImageBitmap(new Blob([exactBytes], { type: input.mimeType }), { imageOrientation: "from-image" });
    const dimensionsMatch = image.width === input.width && image.height === input.height && image.width * image.height <= 40_000_000;
    image.close();
    if (!dimensionsMatch) return { ok: false, reason: "reference_dimensions_mismatch", href };
  } catch {
    return { ok: false, reason: "reference_decode_failed", href };
  }
  let file: File;
  let transfer: DataTransfer;
  try {
    file = new File([exactBytes], input.mimeType === "image/png" ? "prepared-reference.png" : "prepared-reference.jpg", { type: input.mimeType, lastModified: 0 });
    transfer = new DataTransfer();
    transfer.items.add(file);
    const fileBytes = await file.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", fileBytes));
    const fileSha256 = [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
    if (fileSha256 !== input.sha256) return { ok: false, reason: "reference_payload_hash_mismatch", href };
  } catch {
    return { ok: false, reason: "reference_payload_hash_unavailable", href };
  }
  const inputs = [...panel.querySelectorAll<HTMLInputElement>("input[type='file']")];
  const addButtons = [...panel.querySelectorAll<HTMLButtonElement>("button")].filter(visible).filter((button) => name(button) === "Add image");
  if (addButtons.length !== 1) return { ok: false, reason: addButtons.length > 1 ? "add_image_button_ambiguous" : "add_image_button_unavailable", href };
  let fileInput = inputs.length === 1 ? inputs[0] : undefined;
  let inputIsCurrentlyOwned: (candidate: HTMLInputElement, currentPanel: HTMLElement) => boolean = (candidate, currentPanel) => currentPanel.contains(candidate);
  let submitted = false;
  const deliverToInput = (candidate: HTMLInputElement, currentPanel: HTMLElement, activationBound = false): string | undefined => {
    // The menu route may prove ownership through the exact synchronous
    // Upload-action call stack even when the provider detached its input
    // before calling input.click(). The legacy direct-input route always
    // requires a live input owned by the active Animate panel.
    if ((!candidate.isConnected && !activationBound) || (candidate.isConnected && !inputIsCurrentlyOwned(candidate, currentPanel))) return "upload_file_input_ownership_lost";
    const accepted = candidate.accept.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean).sort().join(",");
    if (candidate.multiple || accepted !== "image/jpeg,image/png") return "image_input_contract_unsupported";
    try {
      candidate.files = transfer.files;
    } catch {
      return "file_input_assignment_unsupported";
    }
    if (candidate.files?.length !== 1 || candidate.files[0] !== file || candidate.files[0]?.size !== input.byteSize || candidate.files[0]?.type !== input.mimeType)
      return "file_input_assignment_failed";
    submitted = true;
    try {
      candidate.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      candidate.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    } catch {
      return "upload_event_delivery_uncertain";
    }
    return undefined;
  };
  if (inputs.length !== 1) {
    const addButton = addButtons[0]!;
    if (!addButton.id) addButton.id = `vids-add-image-${crypto.randomUUID()}`;
    const currentAddButton = () => {
      const current = [...panel.querySelectorAll<HTMLButtonElement>("button")].filter(visible).filter((button) => name(button) === "Add image");
      if (current.length === 1) return current[0];
      if (current.length > 1) return undefined;
      return addButton.isConnected ? addButton : undefined;
    };
    const associatedMenus = () => {
      const owner = currentAddButton();
      if (!owner) return [];
      const controlledIds = (owner.getAttribute("aria-controls") ?? "").split(/\s+/).filter(Boolean);
      const byControl = controlledIds.flatMap((id) => { const element = document.getElementById(id); return element ? [element] : []; });
      const byLabel = owner.id ? [...document.querySelectorAll<HTMLElement>("[role='menu'],[role='listbox'],[role='dialog'],[role='group']")]
        .filter((element) => (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).includes(owner.id)) : [];
      return [...new Set([...byControl, ...byLabel])].filter(visible);
    };
    inputIsCurrentlyOwned = (candidate, currentPanel) => currentPanel.contains(candidate) || associatedMenus().some((menu) => menu.contains(candidate));
    const uploadActions = (menus: Element[]) => menus.flatMap((menu) => [...menu.querySelectorAll<HTMLElement>("button,[role='menuitem'],[role='option']")]
      .filter(visible).filter((element) => name(element) === "Upload"));
    let menus = associatedMenus();
    if (!menus.length && inputs.length > 1) return { ok: false, reason: "image_input_ambiguous", href };
    if (!menus.length) {
      try { addButton.click(); } catch { return { ok: false, reason: "upload_source_menu_open_failed", href }; }
      const menuDeadline = Date.now() + Math.max(1_000, Math.min(input.timeoutMs, 30_000));
      while (Date.now() < menuDeadline && !menus.length) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const active = activeAnimatePanel();
        if (active.reason || !active.panel) return { ok: false, reason: active.reason ?? "animate_panel_changed_after_add_image", href };
        panel = active.panel;
        menus = associatedMenus();
      }
    }
    if (!menus.length) {
      const currentButtons = [...panel.querySelectorAll<HTMLButtonElement>("button")].filter(visible).filter((button) => name(button) === "Add image");
      if (!addButton.isConnected && currentButtons.length !== 1) return { ok: false, reason: "add_image_button_replaced_or_missing", href };
      return { ok: false, reason: "upload_source_menu_unavailable", href };
    }
    const activeBeforeUploadAction = activeAnimatePanel();
    if (activeBeforeUploadAction.reason || !activeBeforeUploadAction.panel) return { ok: false, reason: activeBeforeUploadAction.reason ?? "animate_panel_changed_before_upload_action", href };
    panel = activeBeforeUploadAction.panel;
    menus = associatedMenus();
    if (!menus.length) return { ok: false, reason: "upload_source_menu_unavailable", href };
    const actions = uploadActions(menus);
    if (actions.length !== 1) return { ok: false, reason: actions.length ? "upload_source_action_ambiguous" : "upload_source_action_missing", href };
    const relatedInput = (action: HTMLElement, menu: Element): HTMLInputElement | undefined => {
      for (let ancestor = action; ancestor && menu.contains(ancestor); ancestor = ancestor.parentElement!) {
        const localInputs = [...ancestor.querySelectorAll<HTMLInputElement>("input[type='file']")];
        if (ancestor instanceof HTMLInputElement && ancestor.type === "file") localInputs.push(ancestor);
        if (localInputs.length === 1) return localInputs[0];
        if (ancestor === menu) break;
      }
      return undefined;
    };
    const uploadAction = actions[0]!;
    const owningMenu = menus.find((menu) => menu.contains(uploadAction));
    const wrapperInput = owningMenu ? relatedInput(uploadAction, owningMenu) : undefined;
    let uploadActionEvents = 0;
    let activationCalls = 0;
    let activationCandidate: HTMLInputElement | undefined;
    let activationFailure: string | undefined;
    let inUploadActivation = false;
    const onUploadActionEvent = (event: Event) => {
      if (event.target !== uploadAction || event.currentTarget !== uploadAction) return;
      uploadActionEvents += 1;
      if (uploadActionEvents > 1) activationFailure = "upload_source_action_ambiguous";
    };
    const clickDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click");
    if (!clickDescriptor || typeof clickDescriptor.value !== "function" || (!clickDescriptor.configurable && !clickDescriptor.writable))
      return { ok: false, reason: "upload_file_input_activation_unavailable", href };
    const nativeClick = clickDescriptor.value as (this: HTMLElement) => void;
    const recordActivationReceiver = (receiver: HTMLInputElement) => {
      activationCalls += 1;
      // Suppress chooser activation only while this one Upload dispatch is on
      // the stack. Defer delivery until it returns so duplicate receivers fail
      // closed without assigning or dispatching to either input.
      if (activationCalls !== 1) { activationFailure = "upload_file_activation_ambiguous"; return; }
      if (uploadActionEvents !== 1 || activationFailure) { activationFailure ??= "upload_source_action_unavailable"; return; }
      activationCandidate = receiver;
    };
    const interceptedClick = function (this: HTMLElement): void {
      if (!inUploadActivation || this === uploadAction || !(this instanceof HTMLInputElement) || this.type !== "file") {
        Reflect.apply(nativeClick, this, []);
        return;
      }
      recordActivationReceiver(this);
    };
    const restoreClick = () => {
      try { Object.defineProperty(HTMLElement.prototype, "click", clickDescriptor); }
      catch { activationFailure = "upload_activation_cleanup_failed"; }
      uploadAction.removeEventListener("click", onUploadActionEvent, true);
    };
    try {
      uploadAction.addEventListener("click", onUploadActionEvent, true);
      Object.defineProperty(HTMLElement.prototype, "click", { ...clickDescriptor, value: interceptedClick });
    } catch {
      uploadAction.removeEventListener("click", onUploadActionEvent, true);
      return { ok: false, reason: "upload_file_input_activation_unavailable", href };
    }
    try {
      inUploadActivation = true;
      uploadAction.click();
    } catch {
      activationFailure ??= "upload_source_action_failed";
    } finally {
      inUploadActivation = false;
      restoreClick();
    }
    if (activationFailure) return { ok: false, ...(submitted ? { submitted: true } : {}), reason: activationFailure, href };
    if (uploadActionEvents !== 1 || activationCalls !== 1 || !activationCandidate) return { ok: false, reason: "upload_file_input_activation_unavailable", href };
    const activeAfterActivation = activeAnimatePanel();
    if (activeAfterActivation.reason || !activeAfterActivation.panel) return { ok: false, reason: activeAfterActivation.reason ?? "animate_panel_unavailable_after_upload_action", href };
    panel = activeAfterActivation.panel;
    const liveMenus = associatedMenus();
    inputIsCurrentlyOwned = (candidate, currentPanel) => currentPanel.contains(candidate) || liveMenus.some((menu) => menu.isConnected && menu.contains(candidate));
    if (activationCandidate.isConnected && activationCandidate !== wrapperInput && !panel.contains(activationCandidate))
      return { ok: false, reason: "upload_file_input_binding_mismatch", href };
    const deliveryFailure = deliverToInput(activationCandidate, panel, true);
    if (deliveryFailure) return { ok: false, ...(submitted ? { submitted: true } : {}), reason: deliveryFailure, href };
    fileInput = activationCandidate;
  } else {
    const active = activeAnimatePanel();
    if (active.reason || !active.panel) return { ok: false, reason: active.reason ?? "animate_panel_unavailable_before_upload", href };
    panel = active.panel;
    const failure = deliverToInput(fileInput!, panel);
    if (failure) return { ok: false, ...(submitted ? { submitted: true } : {}), reason: failure, href };
  }
  if (!fileInput || !submitted) return { ok: false, reason: "upload_file_input_activation_unavailable", href };
  const deadline = Date.now() + Math.max(1_000, Math.min(input.timeoutMs, 30_000));
  while (Date.now() < deadline) {
    const currentSidebars = [...document.querySelectorAll<HTMLElement>("[role='complementary']")].filter(visible).filter((element) => name(element) === "AI video clip");
    if (currentSidebars.length !== 1) return { ok: false, submitted: true, reason: "ai_sidebar_changed_after_upload", href };
    const currentPanels = [...currentSidebars[0]!.querySelectorAll<HTMLElement>("[role='tabpanel']")].filter(visible).filter((element) => name(element) === "Animate");
    if (currentPanels.length !== 1) return { ok: false, submitted: true, reason: "animate_panel_changed_after_upload", href };
    const currentPanel = currentPanels[0]!;
    const alerts = [...currentPanel.querySelectorAll<HTMLElement>("[role='alert']")].filter(visible);
    if (alerts.length) return { ok: false, submitted: true, reason: "upload_error", href };
    const currentPreviews = [...currentPanel.querySelectorAll<HTMLImageElement>("img[alt='Uploaded image preview']")].filter(visible);
    if (currentPreviews.length > 1) return { ok: false, submitted: true, reason: "preview_ambiguous", href };
    if (currentPreviews.length === 1) {
      const preview = currentPreviews[0]!;
      const removals = [...currentPanel.querySelectorAll<HTMLButtonElement>("button[aria-label='Remove image']")].filter(visible);
      if (preview.complete && preview.naturalWidth > 0 && preview.naturalHeight > 0 && removals.length === 1) {
        if (preview.naturalWidth !== input.width || preview.naturalHeight !== input.height)
          return { ok: false, submitted: true, reason: "uploaded_preview_dimensions_mismatch", href };
        return { ok: true, submitted: true, href, previewLoaded: true, previewWidth: preview.naturalWidth, previewHeight: preview.naturalHeight, removalControlPresent: true };
      }
      if (removals.length > 1) return { ok: false, submitted: true, reason: "remove_control_ambiguous", href };
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { ok: false, submitted: true, reason: "uploaded_preview_timeout", href };
}

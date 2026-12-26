const button = document.querySelector("#reveal");
const status = document.querySelector("#contact");

button.disabled = false;
button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "Retrieving contact…";
    try {
        const response = await fetch("/api/privacy/contact", {
            method:"POST", mode:"same-origin", credentials:"omit", cache:"no-store",
            redirect:"error", signal:AbortSignal.timeout(10000),
            headers:{"Content-Type":"application/json","X-NCAM-Request":"1"}, body:"{}"
        });
        if (!response.ok) throw response.status;
        const {email} = await response.json();
        if (typeof email !== "string" || !email) throw new Error();
        const link = document.createElement("a");
        link.href = "mailto:" + email;
        link.textContent = email;
        status.replaceChildren(link);
        button.hidden = true;
        link.focus();
    } catch (code) {
        status.textContent = code === 429
            ? "Too many requests. Try again in one minute."
            : "The contact address is temporarily unavailable. Please try again later.";
        button.disabled = false;
        button.focus();
    }
});

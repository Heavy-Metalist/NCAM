import {register} from "./registry.mjs";

// A render hook can be imported from its own file as a module grows.
function placeholder(description) {
    return () => {
        const note = document.createElement("p");
        note.textContent = description;
        return note;
    };
}

export const modules = register([
    {
        id: "ncme", name: "Market Exchange", icon: "M3 3v18h18M6 15l5-6 4 3 6-8M16 4h5v5",
        capabilities: ["Viewer", "Editor"],
        render: placeholder("The market workspace is reserved for NCME. No market data is loaded here.")
    },
    {
        id: "nctc", name: "Trading Company", icon: "M3 7h18l-5-5M21 17H3l5 5",
        capabilities: ["Viewer", "Editor"],
        render: placeholder("The trading workspace is reserved for NCTC. No orders are connected.")
    },
    {
        id: "ncpa", name: "Plot Arrangement", icon: "M3 3h18v18H3zM11 3v18M11 12h10",
        capabilities: ["Viewer", "Editor"],
        render: placeholder("The planning workspace is reserved for NCPA. No plot records are loaded.")
    }
]);

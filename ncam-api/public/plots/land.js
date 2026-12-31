export const kinds = Object.freeze({
    public:["Public land","#70B9DF"],
    private:["Private","#BF6666"],
    government:["Government","#9B7BC7"],
    industrial:["Industrial","#555B65"],
    harbor:["Harbor","#96704F"],
    landmark:["Landmarks","#D8C36A"]
});

export function classification(property) {
    if (property.reviews?.length) return ["Ownership review","#E87924"];
    return property.kind === "private" && !property.occupied
        ? ["Vacant private land","#E87924"] : kinds[property.kind];
}

export function validPropertyName(name) {
    return typeof name === "string" && name.length <= 64 && name === name.trim() &&
        /[\p{L}\p{N}]/u.test(name) && /^[\p{L}\p{M}\p{N} _/;'’&(),.-]+$/u.test(name);
}

export function generatedResidence(name) {
    return typeof name==="string" && /^Residence #[1-9][0-9]{0,15}$/.test(name);
}

export function validResident(name) {
    return typeof name==="string" && /^[A-Za-z0-9_]{3,16}$/.test(name);
}

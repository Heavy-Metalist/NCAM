export const kinds = Object.freeze({
    public:["Public land","#70B9DF"],
    government:["Government","#9B7BC7"],
    industrial:["Industrial","#555B65"],
    private:["Private, unoccupied","#D99A4E"],
    harbor:["Harbor","#96704F"],
    landmark:["Landmarks","#D8C36A"]
});

export function classification(property) {
    return property.kind === "private" && property.occupied
        ? ["Private, occupied","#BF6666"] : kinds[property.kind];
}

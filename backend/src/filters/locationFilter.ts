
const US_STATES = new Set(
    `AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY
     LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND
     OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC`
        .split(/\s+/)
);

export function isUSJob(locations: string[]): boolean {
    return locations.some(location => {

        // Check explicit country names
        if (/\b(United States|USA|US)\b|U\.S\./i.test(location)) {
            return true;
        }

        // Check state abbreviations: "Chicago, IL"
        const parts = location.split(",");
        const state = parts[1];

        if (state === undefined) return false;

        return US_STATES.has(state.trim().toUpperCase());
    });
}

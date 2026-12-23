const { EventEmitter } = require("events");
const { subscribe, publish, connectedClientCount } = require("../services/realtimeService");

function fakeResponse() {
  const response = new EventEmitter();
  response.chunks = [];
  response.write = chunk => response.chunks.push(chunk);
  return response;
}

describe("realtime audience delivery", () => {
  test("sends role-scoped events only to matching users", () => {
    const admin = fakeResponse();
    const citizen = fakeResponse();
    const closeAdmin = subscribe(admin, { _id: "admin-1", role: "ADMIN" });
    const closeCitizen = subscribe(citizen, { _id: "citizen-1", role: "CITIZEN" });

    publish("complaint:created", { complaintId: "case-1" }, { roles: ["ADMIN"] });

    expect(admin.chunks.join("")).toContain('"complaintId":"case-1"');
    expect(citizen.chunks.join("")).not.toContain('"complaintId":"case-1"');
    closeAdmin(); closeCitizen();
    expect(connectedClientCount()).toBe(0);
  });

  test("public events reach signed-in and anonymous sessions", () => {
    const signedIn = fakeResponse();
    const anonymous = fakeResponse();
    const closeSignedIn = subscribe(signedIn, { _id: "citizen-1", role: "CITIZEN" });
    const closeAnonymous = subscribe(anonymous, null);

    publish("public:stats", { total: 3 }, { public: true });

    expect(signedIn.chunks.join("")).toContain('"total":3');
    expect(anonymous.chunks.join("")).toContain('"total":3');
    closeSignedIn(); closeAnonymous();
    expect(connectedClientCount()).toBe(0);
  });
});

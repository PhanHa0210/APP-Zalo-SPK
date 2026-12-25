import assert from "node:assert/strict";
import test from "node:test";
import {
  fill,
  getTemplate,
  isLabTemplate,
  isRulesLabTemplate,
  isPostpartumDoctorName,
  POSTPARTUM_DOCTORS,
  POSTPARTUM_CONTRACEPTION_TEMPLATE_ID,
  POSTPARTUM_DEFAULT_DOCTOR,
  previewConsultation,
  sendableTemplates,
  templateData,
} from "../lib/templates.ts";
import { todayNoticeDate } from "../lib/date.ts";

const template = getTemplate(POSTPARTUM_CONTRACEPTION_TEMPLATE_ID);
assert.ok(template);
const sample = { customerName: "Khách Mẫu", customerCode: "KH00999", noticeDate: "23/12/2026" };

test("686375 is an additional manual template, not a reminder, guidance or lab variant", () => {
  assert.deepEqual(sendableTemplates().map(({ id }) => id), ["662162", "663420", "665926", "672174", "686375"]);
  assert.equal(template.title, "Tư vấn tránh thai sau sinh");
  assert.equal(template.needsConsultation, false);
  assert.equal(isLabTemplate(template.id), false);
  assert.equal(isRulesLabTemplate(template.id), false);
});

test("matches the approved postpartum copy, labels, and exact ZBS parameter names", () => {
  assert.deepEqual(template.paragraphs.map((paragraph) => fill(paragraph, sample)), [
    "Xin chào Khách Mẫu,",
    "Lưu ý sau thăm khám: Chưa có kinh trở lại sau sinh vẫn có thể mang thai.",
    "Nếu chưa có kế hoạch sinh thêm, hãy chủ động lựa chọn biện pháp tránh thai phù hợp.",
    "Quý khách có thể trao đổi với Bác Sĩ Nguyễn Trọng Hùng để được khám và tư vấn.",
  ]);
  assert.deepEqual(template.fields, [
    { label: "Mã khách hàng", key: "customer_code" },
    { label: "Ngày gửi", key: "notice_date" },
  ]);
  assert.equal(template.closing, "Trân trọng cảm ơn quý khách.");
  assert.deepEqual(templateData(template, { ...sample, labLines: ["Không dùng"], guidanceTopic: "Không dùng" }), {
    customer_name: "Khách Mẫu",
    Doctor_Name: POSTPARTUM_DEFAULT_DOCTOR,
    customer_code: "KH00999",
    notice_date: "23/12/2026",
  });
  assert.equal(POSTPARTUM_DEFAULT_DOCTOR, "Nguyễn Trọng Hùng");
});

test("round trips a stored doctor snapshot and does not add doctor to old payloads", () => {
  const historical = previewConsultation(template.id, "Nguyễn Văn Mẫu");
  const values = { ...sample, ...historical };
  assert.equal(historical.doctorName, "Nguyễn Văn Mẫu");
  assert.equal(templateData(template, values).Doctor_Name, "Nguyễn Văn Mẫu");
  assert.equal(previewConsultation(template.id, null).doctorName, undefined);
  const rules = getTemplate("662162");
  assert.ok(rules);
  assert.equal(Object.hasOwn(templateData(rules, { ...sample, doctorName: "Không dùng" }), "Doctor_Name"), false);
});

test("the new manual template allows only its configured doctors", () => {
  assert.deepEqual(POSTPARTUM_DOCTORS, [POSTPARTUM_DEFAULT_DOCTOR]);
  assert.equal(isPostpartumDoctorName(POSTPARTUM_DEFAULT_DOCTOR), true);
  for (const invalid of [null, 1, "", "Bác Sĩ Nguyễn Trọng Hùng", "Nguyễn Văn Mẫu", "a".repeat(31)]) {
    assert.equal(isPostpartumDoctorName(invalid), false);
  }
});

test("notice date changes exactly at Vietnam midnight and handles year rollover", () => {
  assert.equal(todayNoticeDate(new Date("2026-12-24T16:59:59.999Z")), "24/12/2026");
  assert.equal(todayNoticeDate(new Date("2026-12-24T17:00:00.000Z")), "25/12/2026");
  assert.equal(todayNoticeDate(new Date("2026-12-31T17:00:00.000Z")), "01/01/2027");
  assert.equal(todayNoticeDate(new Date("2028-02-28T17:00:00.000Z")), "29/02/2028");
});

/** One line under a form's name in the app's pick lists, by what the title says the form is. First match wins. */
const DESCRIPTIONS: [RegExp, string][] = [
  [/job safety|\bJSA\b/i, 'Hazard assessment for the work order'],
  [/hot work/i, 'Permit for welding, cutting or other spark-producing work'],
  [/confined space/i, 'Permit for entering a tank, vessel or other confined space'],
  [/rescue plan/i, 'How people are brought out of a confined space, and by whom'],
  [/permit/i, 'Authorization to carry out controlled work'],
  [/behaviou?r|\bBBS\b|stop card/i, 'Observation of safe and at-risk behavior'],
  [/lock.?out|\bLOTO\b/i, 'Isolation of energy sources before work'],
  [/fall protection|working at height/i, 'Checks for work at height'],
  [/extinguisher/i, 'Fire extinguisher inspection'],
  [/rig inspection/i, 'Safety inspection of the rig'],
  [/noise/i, 'Noise exposure readings'],
  [/gas sampl|air (quality|monitor)/i, 'Air and gas readings at the site'],
  [/calib/i, 'Calibration record for detection equipment'],
  [/incident|near.?miss|accident/i, 'Report or investigation of an incident'],
  [/vehicle|truck/i, 'Vehicle condition check'],
  [/customer.owned/i, 'Inspection of equipment the customer owns'],
  [/rental/i, 'Rental equipment used on the job'],
  [/tailgate|toolbox|safety meeting/i, 'Crew safety meeting record'],
  [/monitor inspection/i, 'Bump test of the gas monitors at the site'],
  [/purchase order/i, 'Items bought from a vendor, with the approval'],
  [/sales ticket/i, 'Work and charges for the customer to sign'],
];

export function formDescription(title: string): string | null {
  return DESCRIPTIONS.find(([pattern]) => pattern.test(title))?.[1] ?? null;
}

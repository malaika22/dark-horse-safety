import { truckPhoto } from './trucks.service';

const photo = (id: number, columnName: string) => ({ url: `https://r2.example/media/${id}.jpg`, kind: 'photo/attachment', formName: 'TRUCK INSPECTION', columnName });

describe('truckPhoto', () => {
  it('takes the latest full front, else a front side, else none', () => {
    expect(truckPhoto([photo(5, 'FULL FRONT'), photo(9, 'FULL FRONT'), photo(12, 'DRIVER SIDE FRONT')])).toContain('/9.jpg');
    expect(truckPhoto([photo(3, 'PASSENGER SIDE FRONT.1'), photo(4, 'FULL BACK')])).toContain('/3.jpg');
    expect(truckPhoto([photo(4, 'PICTURE OF EQUIPMENT')])).toBeNull();
  });
});

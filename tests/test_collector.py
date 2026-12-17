import unittest
from collector import feeds, normalize, arg

class CollectorTests(unittest.TestCase):
    def test_discovery(self):
        document = {'data': {'es': {'feeds': [{'name': 'station_status', 'url': 'status'}, {'name': 'station_information', 'url': 'info'}]}}}
        self.assertEqual(feeds(document)['station_status'], 'status')

    def test_normalize(self):
        s = {'data': {'stations': [{'station_id': '1', 'num_bikes_available': 0, 'is_renting': True}]}}
        i = {'data': {'stations': [{'station_id': '1', 'name': 'Centro', 'capacity': 20}]}}
        stations, rows = normalize(s, i, 123)
        self.assertEqual(stations[0][1], 'Centro')
        self.assertEqual(rows[0][3], 0)
        self.assertIsNone(rows[0][4])

    def test_invalid(self):
        with self.assertRaises(ValueError):
            normalize({'data': {'stations': [{'station_id': '1', 'num_bikes_available': -1}]}}, {'data': {'stations': [{'station_id': '1'}]}}, 123)

    def test_binding(self):
        self.assertEqual(arg(None)['type'], 'null')
        self.assertEqual(arg(12)['value'], '12')

if __name__ == '__main__':
    unittest.main()

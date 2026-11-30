// Download the reviews CSV used by the latest live run (deliverable: reviews CSV sample).
import { storage } from 'hatchable';

export const access = 'public';
export const methods = ['GET'];

export default async function (req, res) {
  try {
    const f = await storage.get('latest_reviews.csv');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="groww_playstore_reviews_12w.csv"');
    return res.send(new TextDecoder().decode(f.buffer));
  } catch (e) {
    return res.status(404).json({ error: 'No live run yet. Click "Fetch live reviews" first.' });
  }
}

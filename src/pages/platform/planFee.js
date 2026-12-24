// A month's (or year's) plan fee. Keys are the database plan names: Solo = Starter (per person, up to 5), Team = Growth and
// Business = Scale (per branch). Scale takes 10% off branches 2 to 4 only, as on zennly.io/businesses/pricing.
export const planFee = (plan, staff, branches, yearly, prices) => {
  if (!plan || plan === 'No plan') return 0;
  const discounted = plan === 'Business' ? Math.max(0, Math.min(branches, 4) - 1) : 0;
  const month = plan === 'Solo' ? prices.Solo * Math.min(staff, 5) : Math.round(prices[plan] * (branches - discounted * 0.1));
  return month * (yearly ? 10 : 1);
};

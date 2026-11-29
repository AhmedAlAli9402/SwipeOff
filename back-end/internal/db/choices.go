package db

import (
	"context"
	"fmt"

	"leftOrRight/internal/types"
)

// dessertCuisineMatch is the condition for a restaurant (aliased r) in the
// "dessert" category: sweets, cafes, bakeries and breakfast places.
const dessertCuisineMatch = `exists (
	select 1
	from unnest(r.cuisines) cuisine
	where lower(cuisine) in ('dessert', 'cafe', 'bakery', 'breakfast', 'brunch')
	   or lower(cuisine) like '%dessert%'
	   or lower(cuisine) like '%cafe%'
	   or lower(cuisine) like '%bakery%'
)`

// RestaurantSummary is a restaurant as the starter picker lists it.
type RestaurantSummary struct {
	ID              string
	Name            string
	Cuisines        []string
	PrimaryImageURL *string
}

// ListRestaurants returns every restaurant, or only dessert places, by name.
func (s *Store) ListRestaurants(ctx context.Context, dessertOnly bool) ([]RestaurantSummary, error) {
	where := ""
	if dessertOnly {
		where = "where " + dessertCuisineMatch
	}
	rows, err := s.Pool.Query(ctx, fmt.Sprintf(`
		select id, name, cuisines, primary_image_url
		from restaurant r
		%s
		order by lower(name) asc
	`, where))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []RestaurantSummary{}
	for rows.Next() {
		var r RestaurantSummary
		if err := rows.Scan(&r.ID, &r.Name, &r.Cuisines, &r.PrimaryImageURL); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RandomRestaurant returns any restaurant, or any dessert place.
func (s *Store) RandomRestaurant(ctx context.Context, dessertOnly bool) (*types.ChoiceItem, error) {
	return scanChoiceRow(s.Pool.QueryRow(ctx, `
		select cr.*
		from choice_restaurant cr
		join restaurant r on r.id = cr.item_id
		where (not $1 or `+dessertCuisineMatch+`)
		order by random()
		limit 1
	`, dessertOnly))
}

// RestaurantOpponent picks the second restaurant of a first battle. It prefers
// one that shares a cuisine with the first when preferSimilar is set and one
// that does not otherwise, then the nearest price.
func (s *Store) RestaurantOpponent(ctx context.Context, firstID string, dessertOnly, preferSimilar bool) (*types.ChoiceItem, error) {
	return scanChoiceRow(s.Pool.QueryRow(ctx, `
		with inc as (select * from restaurant where id = $1)
		select cr.*
		from choice_restaurant cr
		join restaurant r on r.id = cr.item_id
		where r.id <> $1
		  and (not $2 or `+dessertCuisineMatch+`)
		order by
		  case
		    when $3 then
		      case when r.cuisines && (select cuisines from inc) then 0 else 1 end
		    else
		      case when r.cuisines && (select cuisines from inc) then 1 else 0 end
		  end asc,
		  abs(
		     (case (select price from inc)
		        when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		     -
		     (case r.price when '$' then 1 when '$$' then 2 when '$$$' then 3 when '$$$$' then 4 end)
		  ) asc nulls last,
		  random()
		limit 1
	`, firstID, dessertOnly, preferSimilar))
}

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { searchPlaces } from '../../api/client'
import type { Place } from '../../api/types'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { Spinner } from '../ui'

const MIN_QUERY_LENGTH = 3
const DEBOUNCE_MS = 250

interface Props {
  label: string
  placeholder: string
  value: Place | null
  onChange: (place: Place | null) => void
  marker: ReactNode
}

/** Text box with place suggestions (an ARIA combobox). The value is a resolved place, not free text. */
export function PlaceInput({ label, placeholder, value, onChange, marker }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState(value?.label ?? '')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  // Follow values set from outside (examples, swap).
  useEffect(() => {
    if (value) setText(value.label)
  }, [value])

  const query = useDebouncedValue(text.trim(), DEBOUNCE_MS)
  const searchable = open && query.length >= MIN_QUERY_LENGTH && query !== value?.label
  const search = useQuery({
    queryKey: ['places', query],
    queryFn: ({ signal }) => searchPlaces(query, signal),
    enabled: searchable,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  })
  const results = searchable ? (search.data ?? []) : []
  const showList = searchable && (search.isFetched || search.isError)

  const choose = (place: Place) => {
    onChange(place)
    setText(place.label)
    setOpen(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (results.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActiveIndex((index) => (index + step + results.length) % results.length)
      }
    } else if (event.key === 'Enter' && open && results[activeIndex]) {
      event.preventDefault()
      choose(results[activeIndex])
    }
  }

  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">{marker}</span>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setOpen(true)
          setActiveIndex(0)
          if (value) onChange(null)
        }}
        onFocus={(event) => {
          event.target.select()
          setOpen(true)
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className="h-10 w-full rounded-lg border border-line bg-canvas pr-9 pl-9 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
      />
      {search.isFetching && searchable && <Spinner className="absolute top-3 right-3 text-faint" />}

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute top-full right-0 left-0 z-30 mt-1 max-h-64 overflow-auto rounded-lg border border-line bg-raised py-1 shadow-2xl shadow-black/50"
        >
          {results.map((place, index) => (
            <li
              key={`${place.label}-${place.lat}-${place.lon}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              // Keep focus in the input so the click is not lost to a blur.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(place)}
              onMouseEnter={() => setActiveIndex(index)}
              className={`cursor-pointer px-3 py-2 text-sm ${index === activeIndex ? 'bg-hover text-ink' : 'text-muted'}`}
            >
              {place.label}
            </li>
          ))}
          {results.length === 0 && (
            <li className="px-3 py-2 text-sm text-faint">
              {search.isError ? 'Place search is unavailable. Try again.' : 'No matching places.'}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

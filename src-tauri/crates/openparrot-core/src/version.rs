#[derive(Clone, Debug, Eq, PartialEq)]
struct SemanticVersion {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Option<Vec<Identifier>>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Identifier {
    Numeric(u64),
    Text(String),
}

pub fn is_valid_semver(value: &str) -> bool {
    parse(value).is_some()
}

pub fn compare_semver(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    Some(compare(&parse(left)?, &parse(right)?))
}

fn parse(value: &str) -> Option<SemanticVersion> {
    if value.is_empty() || value.contains('+') {
        return None;
    }
    let (core, prerelease) = value
        .split_once('-')
        .map_or((value, None), |(core, suffix)| (core, Some(suffix)));
    let mut parts = core.split('.');
    let major = number(parts.next()?)?;
    let minor = number(parts.next()?)?;
    let patch = number(parts.next()?)?;
    if parts.next().is_some() {
        return None;
    }
    let prerelease = match prerelease {
        Some(suffix) => {
            if suffix.is_empty() {
                return None;
            }
            Some(
                suffix
                    .split('.')
                    .map(|part| {
                        if part.is_empty()
                            || !part.chars().all(|character| {
                                character.is_ascii_alphanumeric() || character == '-'
                            })
                        {
                            return None;
                        }
                        if part.chars().all(|character| character.is_ascii_digit()) {
                            number(part).map(Identifier::Numeric)
                        } else {
                            Some(Identifier::Text(part.to_owned()))
                        }
                    })
                    .collect::<Option<Vec<_>>>()?,
            )
        }
        None => None,
    };
    Some(SemanticVersion {
        major,
        minor,
        patch,
        prerelease,
    })
}

fn number(value: &str) -> Option<u64> {
    if value.is_empty() || value.len() > 1 && value.starts_with('0') {
        return None;
    }
    value.parse().ok()
}

fn compare(left: &SemanticVersion, right: &SemanticVersion) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let core = (left.major, left.minor, left.patch).cmp(&(right.major, right.minor, right.patch));
    if core != Ordering::Equal {
        return core;
    }
    match (&left.prerelease, &right.prerelease) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(left), Some(right)) => {
            for (left, right) in left.iter().zip(right) {
                let ordering = match (left, right) {
                    (Identifier::Numeric(left), Identifier::Numeric(right)) => left.cmp(right),
                    (Identifier::Numeric(_), Identifier::Text(_)) => Ordering::Less,
                    (Identifier::Text(_), Identifier::Numeric(_)) => Ordering::Greater,
                    (Identifier::Text(left), Identifier::Text(right)) => left.cmp(right),
                };
                if ordering != Ordering::Equal {
                    return ordering;
                }
            }
            left.len().cmp(&right.len())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{compare_semver, is_valid_semver};
    use std::cmp::Ordering;

    #[test]
    fn compares_numeric_components_and_prereleases() {
        assert_eq!(compare_semver("2.10.0", "2.9.9"), Some(Ordering::Greater));
        assert_eq!(compare_semver("2.1.0-rc.1", "2.1.0"), Some(Ordering::Less));
        assert_eq!(compare_semver("2.1.0", "2.1.0"), Some(Ordering::Equal));
        assert!(!is_valid_semver("2.01.0"));
        assert!(!is_valid_semver("2.1"));
    }
}

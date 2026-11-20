from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    """JSON uses camelCase (what the screens expect); Python code uses snake_case."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    def to_doc(self, **kwargs) -> dict:
        return self.model_dump(by_alias=True, **kwargs)

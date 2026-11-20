from fastapi import APIRouter, Depends

from ..account.service import load_profile
from ..auth import CurrentUser, current_user
from ..store import Store, get_store
from .models import Made, Template, TemplateChange, TemplateIn, UseIn
from .service import Templates

router = APIRouter(prefix="/api/templates", tags=["templates"])


def templates_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Templates:
    profile = load_profile(store, user)
    return Templates(store, user.uid, profile.time_zone)


@router.get("", response_model=list[Template])
def list_templates(templates: Templates = Depends(templates_for)):
    return templates.all()


@router.post("", response_model=Template, status_code=201)
def create_template(data: TemplateIn, templates: Templates = Depends(templates_for)):
    return templates.create(data)


@router.get("/{template_id}", response_model=Template)
def get_template(template_id: str, templates: Templates = Depends(templates_for)):
    return templates.get(template_id)


@router.patch("/{template_id}", response_model=Template)
def change_template(template_id: str, change: TemplateChange, templates: Templates = Depends(templates_for)):
    return templates.change(template_id, change)


@router.delete("/{template_id}", status_code=204)
def delete_template(template_id: str, templates: Templates = Depends(templates_for)):
    templates.delete(template_id)


@router.post("/{template_id}/use", response_model=Made, status_code=201)
def use_template(template_id: str, data: UseIn, templates: Templates = Depends(templates_for)):
    return templates.make(template_id, data.day)
